package main

import (
	"testing"
	"time"

	"golang.org/x/oauth2"
)

func TestSessionDeadline(t *testing.T) {
	start := time.Unix(1800000000, 0)
	at := func(hours int) time.Time { return start.Add(time.Duration(hours) * time.Hour) }
	for _, tc := range []struct {
		name                         string
		current, action, limit, want time.Time
	}{
		{"initial sign in", time.Time{}, start, at(24), at(8)},
		{"read does not prolong", at(8), time.Time{}, at(24), at(8)},
		{"activity after seven hours", at(8), at(7), at(24), at(15)},
		{"delayed report uses interaction time", at(8), at(7).Add(-20 * time.Second), at(24), at(15).Add(-20 * time.Second)},
		{"older tab cannot shorten", at(15), at(6), at(24), at(15)},
		{"absolute limit wins", at(23), at(22), at(24), at(24)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := sessionDeadline(tc.current, tc.action, tc.limit); !got.Equal(tc.want) {
				t.Fatalf("got %v, want %v", got, tc.want)
			}
		})
	}
}

func TestProviderExpiry(t *testing.T) {
	now := time.Unix(1800000000, 0)
	token := func(value any) *oauth2.Token {
		return (&oauth2.Token{}).WithExtra(map[string]any{"refresh_expires_in": value})
	}
	got, err := providerExpiry(token(float64(900)), now)
	if err != nil || !got.Equal(now.Add(15*time.Minute)) {
		t.Fatalf("short remaining provider lifetime lost: %v, %v", got, err)
	}
	for _, value := range []any{nil, float64(-1), float64(0), float64(86401)} {
		if _, err := providerExpiry(token(value), now); err == nil {
			t.Fatalf("accepted invalid provider lifetime %v", value)
		}
	}
}
