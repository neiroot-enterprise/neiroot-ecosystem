package inbound

import (
	"encoding/base64"
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"

	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/internal/platform/identity"
	app "neiroot/services/core/internal/modules/ecosystem/application"
)

func PersonalEcosystemRoutes(r chi.Router, service app.PersonalEcosystemService, issuer string) {
	r.Get("/api/v2/me/profile/photo", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		subject := identity.Current(r.Context()).Subject
		photos, err := service.Photos(r.Context(), issuer, []string{subject})
		if err != nil {
			platform.WriteError(w, r, platform.Fail(503, "photo_unavailable", "Не удалось загрузить фото."))
			return
		}
		platform.JSON(w, 200, contracts.ProfilePhoto{Photo: photos[subject]})
	})
	r.Get("/api/v2/me/profile/photo/source", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		ctx := r.Context()
		source, err := service.PhotoSource(ctx, issuer, identity.Current(ctx).Subject)
		if err != nil {
			platform.WriteError(w, r, platform.Fail(503, "photo_unavailable", "Не удалось загрузить исходное фото."))
			return
		}
		if source == nil {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		platform.JSON(w, http.StatusOK, contracts.ProfilePhotoSource{
			Data:      base64.StdEncoding.EncodeToString(source.Bytes),
			MediaType: source.MediaType,
			Crop:      contracts.ProfilePhotoCrop{Zoom: source.Crop.Zoom, X: source.Crop.X, Y: source.Crop.Y},
		})
	})
	r.Put("/api/v2/me/profile/photo", func(w http.ResponseWriter, r *http.Request) {
		var input struct {
			Photo    *string                     `json:"photo"`
			Preview  string                      `json:"preview,omitempty"`
			Original string                      `json:"original,omitempty"`
			Crop     *contracts.ProfilePhotoCrop `json:"crop,omitempty"`
		}
		if err := platform.DecodeLimit(w, r, &input, app.MaxProfilePhotoBody); err != nil {
			platform.WriteError(w, r, err)
			return
		}
		if input.Photo == nil {
			platform.WriteError(w, r, platform.Fail(400, "invalid_request", "Укажите фото."))
			return
		}
		var crop *app.PhotoCrop
		if input.Crop != nil {
			crop = &app.PhotoCrop{Zoom: input.Crop.Zoom, X: input.Crop.X, Y: input.Crop.Y}
		}
		photo, err := service.SetPhoto(r.Context(), issuer, identity.Current(r.Context()).Subject, *input.Photo, input.Preview, input.Original, crop)
		if errors.Is(err, app.ErrInvalidPhoto) {
			platform.WriteError(w, r, platform.Fail(422, "invalid_photo", "Не удалось обработать фото."))
			return
		}
		if err != nil {
			platform.WriteError(w, r, platform.Fail(503, "photo_unavailable", "Не удалось сохранить фото."))
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		platform.JSON(w, http.StatusOK, contracts.ProfilePhoto{Photo: photo})
	})
	r.Get("/api/v2/me/ecosystem", func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		result, err := service.Get(ctx, issuer, identity.Current(ctx).Subject)
		if err != nil {
			platform.WriteError(w, r, platform.Fail(http.StatusServiceUnavailable, "ecosystem_unavailable", "Личная экосистема временно недоступна. Попробуйте ещё раз."))
			return
		}
		enterprises := make([]contracts.PersonalEnterprise, 0, len(result.Enterprises))
		for _, enterprise := range result.Enterprises {
			enterprises = append(enterprises, contracts.PersonalEnterprise{
				Id: enterprise.ID, Name: enterprise.Name, Role: contracts.Role(enterprise.Role),
			})
		}
		platform.JSON(w, http.StatusOK, contracts.PersonalEcosystem{
			Id: result.ID, Name: result.Name, Enterprises: enterprises,
		})
	})
	r.Get("/api/v2/me/ecosystem/name", func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		name, err := service.GetName(ctx, issuer, identity.Current(ctx).Subject)
		if err != nil {
			platform.WriteError(w, r, platform.Fail(http.StatusServiceUnavailable, "ecosystem_unavailable", "Личная экосистема временно недоступна. Попробуйте ещё раз."))
			return
		}
		platform.JSON(w, http.StatusOK, contracts.PersonalEcosystemNameResult{Name: name})
	})
	r.Put("/api/v2/me/ecosystem/name", func(w http.ResponseWriter, r *http.Request) {
		var input contracts.PersonalEcosystemName
		if err := platform.Decode(w, r, &input); err != nil {
			platform.WriteError(w, r, err)
			return
		}
		ctx := r.Context()
		err := service.SetName(ctx, issuer, identity.Current(ctx).Subject, input.Name)
		if errors.Is(err, app.ErrInvalidPersonalEcosystemName) {
			platform.WriteError(w, r, platform.Fail(http.StatusUnprocessableEntity, "invalid_name", "Укажите название экосистемы длиной от 1 до 120 символов."))
			return
		}
		if err != nil {
			platform.WriteError(w, r, platform.Fail(http.StatusServiceUnavailable, "ecosystem_unavailable", "Не удалось сохранить название. Попробуйте ещё раз."))
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
}
