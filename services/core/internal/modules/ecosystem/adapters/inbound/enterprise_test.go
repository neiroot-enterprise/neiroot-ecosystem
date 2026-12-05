package inbound

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"neiroot/internal/contracts"
	app "neiroot/services/core/internal/modules/ecosystem/application"
)

func TestEnterpriseV2ErrorResponses(t *testing.T) {
	service := app.EnterpriseService{}
	const validKey = "test-operation-key"
	_, missingIdentity := service.Create(t.Context(), "", "subject", validKey, "Мастерская")
	_, invalidName := service.Create(t.Context(), "issuer", "subject", validKey, " ")
	_, invalidKey := service.Create(t.Context(), "issuer", "subject", "short", "Мастерская")
	const requestID = "enterprise-test-request"
	tests := []struct {
		name   string
		err    error
		status int
		code   string
		text   string
	}{
		{"identity", missingIdentity, 401, "unauthenticated", "Войдите в аккаунт."},
		{"onboarding", fmt.Errorf("reserve: %w", app.ErrEnterpriseOnboardingRequired), 403, "onboarding_required", "Сначала задайте название личной экосистемы."},
		{"conflict", app.ErrEnterpriseKeyConflict, 409, "idempotency_conflict", "Название изменилось. Откройте форму заново и повторите сохранение."},
		{"name", invalidName, 422, "invalid_name", "Наименование должно содержать от 1 до 200 символов."},
		{"key", invalidKey, 422, "invalid_idempotency_key", "Укажите ключ операции длиной от 16 до 100 байт."},
		{"unavailable", errors.New("private connection detail"), 503, "enterprise_unavailable", "Не удалось подготовить предприятие. Нажмите «Сохранить», чтобы повторить. Если ошибка повторяется, обратитесь к администратору."},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if tt.err == nil {
				t.Fatal("expected a scenario error")
			}
			req := httptest.NewRequest(http.MethodPost, "/api/v2/enterprises", nil)
			req.Header.Set("X-Request-ID", requestID)
			response := httptest.NewRecorder()
			writeEnterpriseError(response, req, tt.err)
			if response.Code != tt.status {
				t.Fatalf("HTTP %d, want %d: %s", response.Code, tt.status, response.Body.String())
			}
			var got contracts.APIError
			if err := json.NewDecoder(response.Body).Decode(&got); err != nil {
				t.Fatal(err)
			}
			want := contracts.APIError{Code: tt.code, Message: tt.text, RequestID: requestID}
			if got != want {
				t.Fatalf("response = %+v, want %+v", got, want)
			}
		})
	}
}
