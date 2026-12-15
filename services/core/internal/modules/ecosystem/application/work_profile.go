package application

import (
	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/internal/security"
	"net/mail"
	"slices"
	"strings"
)

// Only explicit name changes override differing legacy workplace names.
type ProfileSettings struct {
	Profile       contracts.WorkProfile
	NameConfirmed bool
}

func (s *ProfileSettings) Initialize(actor security.Principal) {
	if s.Profile.Version != nil {
		return
	}
	v := 1
	p := contracts.WorkProfile{FullName: actor.FullName, FirstName: &actor.FirstName, LastName: &actor.LastName, MiddleName: &actor.MiddleName, Version: &v}
	if p.FullName == "" {
		p.FullName = strings.TrimSpace(actor.LastName + " " + actor.FirstName + " " + actor.MiddleName)
	}
	contacts := []contracts.WorkContact{}
	for _, pair := range []struct {
		kind  contracts.WorkContactKind
		value string
	}{{"phone", actor.Phone}, {"email", actor.Email}} {
		if pair.value == "" {
			continue
		}
		if pair.kind == "phone" {
			phone, err := platform.Phone(pair.value)
			if err != nil {
				continue
			}
			pair.value = phone
		}
		login := true
		all := contracts.WorkContactVisibilityAll
		contacts = append(contacts, contracts.WorkContact{Id: uuid.NewSHA1(uuid.NameSpaceOID, []byte(actor.Subject+":"+string(pair.kind))), Kind: pair.kind, Value: pair.value, ForLogin: &login, Visibility: &all})
	}
	p.Contacts = &contacts
	s.Profile = p
}

func (s *ProfileSettings) Change(input contracts.WorkProfileChange) error {
	p := &s.Profile
	invalid := platform.Fail(422, "invalid_profile", "Проверьте имя и контакты.")
	if input.Version != *p.Version {
		return platform.Fail(409, "profile_changed", "Обновите профиль.")
	}
	if input.PhotoId != nil {
		return platform.Fail(422, "photo_unavailable", "Загрузка фото недоступна.")
	}
	if input.FirstName != nil || input.LastName != nil || input.MiddleName != nil {
		for _, part := range []struct{ src, dst *string }{{input.FirstName, p.FirstName}, {input.LastName, p.LastName}, {input.MiddleName, p.MiddleName}} {
			if part.src != nil {
				*part.dst = strings.TrimSpace(*part.src)
			}
		}
		p.FullName = strings.TrimSpace(*p.LastName + " " + *p.FirstName + " " + *p.MiddleName)
		if *p.FirstName == "" || *p.LastName == "" || len([]rune(p.FullName)) > 200 {
			return invalid
		}
		s.NameConfirmed = true
	}
	if input.AdditionalContacts != nil {
		existing := map[uuid.UUID]contracts.WorkContact{}
		seen := map[string]bool{}
		contacts := []contracts.WorkContact{}
		for _, c := range *p.Contacts {
			if c.ForLogin != nil && *c.ForLogin {
				contacts = append(contacts, c)
				seen[c.Value] = true
			} else {
				existing[c.Id] = c
			}
		}
		for _, item := range *input.AdditionalContacts {
			all := contracts.WorkContactVisibilityAll
			c := contracts.WorkContact{Id: uuid.New(), Kind: contracts.WorkContactKind(item.Kind), Visibility: &all}
			if item.Id != nil {
				old, ok := existing[*item.Id]
				if !ok || old.Kind != c.Kind {
					return invalid
				}
				c = old
				delete(existing, *item.Id)
			}
			c.Value = strings.TrimSpace(item.Value)
			switch c.Kind {
			case "phone":
				v, e := platform.Phone(c.Value)
				if e != nil {
					return e
				}
				c.Value = v
			case "email":
				c.Value = strings.ToLower(c.Value)
				v, e := mail.ParseAddress(c.Value)
				if e != nil || v.Address != c.Value || len(c.Value) > 254 {
					return invalid
				}
			default:
				return invalid
			}
			if seen[c.Value] {
				return invalid
			}
			seen[c.Value] = true
			contacts = append(contacts, c)
		}
		p.Contacts = &contacts
	}
	if input.Visibility != nil {
		for _, change := range *input.Visibility {
			i := slices.IndexFunc(*p.Contacts, func(c contracts.WorkContact) bool { return c.Id == change.ContactId })
			mode := contracts.WorkContactVisibility(change.Mode)
			if i < 0 || !mode.Valid() || (mode == "except") != (change.ExcludedEnterpriseIds != nil && len(*change.ExcludedEnterpriseIds) > 0) {
				return invalid
			}
			c := &(*p.Contacts)[i]
			c.Visibility = &mode
			c.ExcludedEnterpriseIds = change.ExcludedEnterpriseIds
		}
	}
	(*p.Version)++
	return nil
}

func (s ProfileSettings) VisibleContacts(tenant uuid.UUID, employee uuid.UUID, phone, email string, self bool) []contracts.WorkContact {
	list := []contracts.WorkContact{}
	if s.Profile.Contacts != nil {
		for _, c := range *s.Profile.Contacts {
			// Consume the local copy before applying visibility. Otherwise a matching
			// additional contact could reappear through the legacy fallback.
			if c.Kind == "phone" && phoneSearch(c.Value) == phoneSearch(phone) {
				phone = ""
			} else if c.Kind == "email" && strings.EqualFold(c.Value, email) {
				email = ""
			} else if c.ForLogin != nil && *c.ForLogin {
				// Login claims alone never publish a contact to another workplace.
				continue
			}
			if !self && c.Visibility != nil && (*c.Visibility == "self" || *c.Visibility == "except" && c.ExcludedEnterpriseIds != nil && slices.Contains(*c.ExcludedEnterpriseIds, tenant)) {
				continue
			}
			if !self {
				c.Visibility = nil
				c.ForLogin = nil
				c.ExcludedEnterpriseIds = nil
			}
			list = append(list, c)
		}
	}
	for _, item := range []contracts.WorkContact{{Kind: "phone", Value: phone}, {Kind: "email", Value: email}} {
		if item.Value != "" {
			item.Id = uuid.NewSHA1(employee, []byte(item.Kind))
			list = append(list, item)
		}
	}
	return list
}
