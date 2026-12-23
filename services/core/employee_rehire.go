package main

import (
	"context"
	"encoding/json"
	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	app "neiroot/services/core/internal/modules/ecosystem/application"
	"net/http"
	"unicode/utf8"
)

func (h employeeWorkspaceHTTP) rehireEmployee(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
	var in contracts.WorkRehire
	if err := platform.Decode(w, r, &in); err != nil {
		return nil, err
	}
	key := r.Header.Get("Idempotency-Key")
	if in.PreviousPeriodId == uuid.Nil || utf8.RuneCountInString(key) < 16 || utf8.RuneCountInString(key) > 100 {
		return nil, platform.Fail(422, "invalid_rehire", "Укажите прежний период и ключ команды.")
	}
	payload, _ := json.Marshal(in)
	period := uuid.NewSHA1(uuid.NameSpaceOID, []byte("rehire:"+s.tenant+":"+s.employee+":"+s.actor.Subject+":"+key+":"+string(payload)))
	var result contracts.WorkCreated
	err := s.workspace.DB.Within(r.Context(), s.tenant, func(ctx context.Context) error {
		if _, err := s.authorizeHire(ctx, s.actor.Subject, true); err != nil {
			return err
		}
		record, err := s.repo.Get(ctx, s.tenant, s.employee)
		if err != nil {
			return err
		}
		placements, err := employmentPlacements(in.Placements)
		if err != nil {
			return err
		}
		if len(placements) > 0 {
			if err := s.authorizeAssignmentChange(ctx, s.tenant, s.actor.Subject, s.employee, placements, "", nil, false); err != nil {
				return err
			}
		}
		grants, err := s.members.Grants(ctx, s.tenant, []string{s.employee})
		if err != nil {
			return err
		}
		grant, ok := grants[s.employee]
		if !ok {
			return platform.Fail(404, "employee_not_found", "Сотрудник не найден.")
		}
		connected := grant.Subject != ""
		replay, err := s.repo.RehirePeriod(ctx, s.tenant, s.employee, in.PreviousPeriodId.String(), period.String())
		if err != nil {
			return err
		}
		if !replay {
			if err = s.members.StartUserPeriod(ctx, s.tenant, period.String(), s.employee); err != nil {
				return err
			}
			if err = s.members.RestoreUserMembership(ctx, s.tenant, s.employee, connected); err != nil {
				return err
			}
			if err := s.addEmploymentPlacements(ctx, period.String(), placements); err != nil {
				return err
			}
			if !connected {
				link, err := s.reissueEmployeeInvitation(ctx, period.String(), "", "")
				if err != nil {
					return err
				}
				result.InvitationUrl = &link.InvitationURL
			}
		} else if !connected {
			inv, err := s.members.CurrentInvitation(ctx, s.tenant, s.employee)
			if err != nil {
				return err
			}
			if inv.Token != "" && !inv.Revoked {
				url := platform.EmployeeInvitationURL(s.settings.PublicURL, true, s.tenant, inv.Token)
				result.InvitationUrl = &url
			}
		}
		employee := uuid.MustParse(s.employee)
		tenant := uuid.MustParse(s.tenant)
		role := contracts.Role("user")
		place := contracts.WorkPlace{EmployeeId: employee, EnterpriseId: tenant, Name: s.workspace.Name, AllowedActions: []string{}, Connected: &connected, Role: &role, Period: &contracts.WorkPeriod{Id: period, State: contracts.WorkPeriodStateOpen}}
		result.Card = contracts.WorkCard{CardEmployeeId: &employee, CardEnterpriseId: &tenant, Profile: contracts.WorkProfile{FullName: record.FullName}, Places: []contracts.WorkPlace{place}}
		return nil
	})
	return result, err
}

func employmentPlacements(input *[]contracts.WorkPlacement) ([]app.EmploymentPlacement, error) {
	if input == nil {
		return nil, nil
	}
	var placements []app.EmploymentPlacement

	for _, p := range *input {
		var target app.EmploymentPlacement
		if p.DepartmentId != nil {
			target.Department = p.DepartmentId.String()
		}
		if p.PositionId != nil {
			target.Position = p.PositionId.String()
		}
		if target.Department == "" && target.Position == "" {
			return nil, platform.Fail(422, "invalid_placement", "Укажите отдел или должность.")
		}
		placements = append(placements, target)
	}

	return placements, nil
}
func (s employeeSession) addEmploymentPlacements(ctx context.Context, period string, placements []app.EmploymentPlacement) error {
	var err error
	for _, p := range placements {
		if p.Position != "" {
			err = s.repo.AddPositionAssignment(ctx, s.tenant, period, p.Position, p.Department, platform.UUID())
		} else {
			err = s.repo.AddRehireDepartment(ctx, s.tenant, period, p.Department)
		}
		if err != nil {
			return err
		}
	}
	return nil
}
