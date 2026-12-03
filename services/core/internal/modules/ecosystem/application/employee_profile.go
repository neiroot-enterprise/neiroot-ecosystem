package application

import (
	"strings"

	"neiroot/internal/platform"
	"neiroot/internal/security"
	"neiroot/services/core/internal/modules/ecosystem/domain"
)

func EmployeeProfile(name security.PersonName, phone, email string) (domain.Employee, error) {
	phone, err := platform.Phone(phone)
	if err != nil {
		return domain.Employee{}, err
	}
	profile := domain.Employee{
		LastName: strings.TrimSpace(name.LastName), FirstName: strings.TrimSpace(name.FirstName),
		MiddleName: strings.TrimSpace(name.MiddleName), Phone: phone, Email: strings.ToLower(strings.TrimSpace(email)),
	}
	if profile.LastName == "" || profile.FirstName == "" {
		return profile, platform.Fail(422, "invalid_name", "Укажите фамилию и имя сотрудника.")
	}
	profile.FullName = strings.TrimSpace(profile.LastName + " " + profile.FirstName + " " + profile.MiddleName)
	if err := profile.Validate(); err != nil {
		return profile, platform.Fail(422, err.Error(), "Проверьте ФИО, email и телефон.")
	}
	return profile, nil
}

func ValidateEmployeePassword(password string) error {
	if len([]rune(password)) < 8 || len(password) > 256 {
		return platform.Fail(422, "invalid_password", "Пароль должен содержать от 8 до 256 символов.")
	}
	return nil
}
