package main

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"golang.org/x/oauth2"
	"neiroot/internal/platform"
)

const sessionIdle = 8 * time.Hour

func expiredSession() error {
	return platform.Fail(401, "session_expired", "Сессия истекла. Войдите снова.")
}

// Keycloak limits refresh_expires_in by both its idle timeout and the absolute
// SSO lifetime. Never grant more time than the identity provider returned.
func providerExpiry(token *oauth2.Token, started time.Time) (time.Time, error) {
	seconds, ok := token.Extra("refresh_expires_in").(float64)
	if !ok || seconds <= 0 || seconds > 86400 {
		return time.Time{}, platform.Fail(503, "session_unavailable", "Не удалось подтвердить срок сеанса. Повторите вход.")
	}
	return started.Truncate(time.Second).Add(time.Duration(seconds) * time.Second), nil
}

func sessionDeadline(current, activity, limit time.Time) time.Time {
	if !activity.IsZero() && activity.Add(sessionIdle).After(current) {
		current = activity.Add(sessionIdle)
	}
	if limit.Before(current) {
		return limit
	}
	return current
}

func setSessionCookie(w http.ResponseWriter, v *session) {
	seconds := int((time.Until(v.Expiry) + time.Second - 1) / time.Second)
	cookie(w, "__Host-neiroot", v.ID, max(1, seconds))
}

func writeRemaining(w http.ResponseWriter, v *session) {
	w.Header().Set(remainingHeader, strconv.FormatInt(max(0, time.Until(v.Expiry).Milliseconds()), 10))
}

// Called under the session lock. Refresh explicitly on activity so Keycloak
// also sees the interaction when the access token is still valid.
func (s *server) refreshSession(ctx context.Context, v *session, activity time.Time) error {
	ctx = context.WithValue(ctx, oauth2.HTTPClient, s.HTTP)
	started := time.Now()
	token, err := s.OAuth.TokenSource(ctx, &oauth2.Token{RefreshToken: v.Refresh}).Token()
	if err != nil {
		var rejected *oauth2.RetrieveError
		if errors.As(err, &rejected) && rejected.ErrorCode == "invalid_grant" {
			return expiredSession()
		}
		return platform.Fail(503, "session_unavailable", "Не удалось обновить сеанс. Повторите действие.")
	}
	limit, err := providerExpiry(token, started)
	if err != nil {
		return err
	}
	if token.RefreshToken != "" {
		v.Refresh = token.RefreshToken
	}
	v.Access, v.AccessExpiry = token.AccessToken, token.Expiry
	v.Expiry = sessionDeadline(v.Expiry, activity, limit)
	// An expired or deleted session must never be recreated by a late response.
	err = s.DB.Pool.QueryRow(ctx, `UPDATE sessions SET access_token=$2,refresh_token=$3,
 access_expires_at=$4,expires_at=LEAST(GREATEST(expires_at,$5),$6)
 WHERE id_hash=$1 AND expires_at>now() AND $6::timestamptz>now() RETURNING expires_at`,
		hash(v.ID), s.encrypt(v.Access), s.encrypt(v.Refresh), v.AccessExpiry, v.Expiry, limit).Scan(&v.Expiry)
	if errors.Is(err, pgx.ErrNoRows) {
		return expiredSession()
	}
	if err != nil {
		return platform.Fail(503, "session_unavailable", "Не удалось сохранить сеанс. Повторите действие.")
	}
	return nil
}

func (s *server) recordActivity(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	age, err := strconv.ParseInt(r.Header.Get("X-Neiroot-Activity-Age-Ms"), 10, 64)
	if err != nil || age < 0 || age >= sessionIdle.Milliseconds() {
		platform.WriteError(w, r, platform.Fail(400, "invalid_activity_age", "Не удалось определить время действия."))
		return
	}
	// safeOrigin runs for every POST. sessionForRequest checks CSRF under the
	// same lock as refresh, before contacting Keycloak or changing the deadline.
	v, err := s.sessionForRequest(w, r, time.Now().Add(-time.Duration(age)*time.Millisecond))
	if err != nil {
		platform.WriteError(w, r, err)
		return
	}
	setSessionCookie(w, v)
	writeRemaining(w, v)
	w.WriteHeader(http.StatusNoContent)
}
