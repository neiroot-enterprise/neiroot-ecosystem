package application

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"neiroot/internal/contracts"
)

type assignmentRecorder struct {
	WorkspaceAssignmentRepository
	period          string
	directory, work []string
}

func (r *assignmentRecorder) OpenPeriod(context.Context, string, string) (string, error) {
	return r.period, nil
}
func (r *assignmentRecorder) DepartmentArchived(context.Context, string, string) (bool, error) {
	return false, nil
}
func (r *assignmentRecorder) Assign(_ context.Context, _, _, department string, add bool) error {
	if add {
		department = "+" + department
	}
	r.directory = append(r.directory, department)
	return nil
}
func (r *assignmentRecorder) SetDepartmentAssignment(_ context.Context, _, period, department string, add bool) error {
	if add {
		department = "+" + department
	}
	r.work = append(r.work, period+department)
	return nil
}

func TestDepartmentChangeFollowsOpenPeriod(t *testing.T) {
	oldID, newID := uuid.New(), uuid.New()
	input := contracts.UpdateEnterpriseEmployeeAssignmentsInput{
		Remove: []contracts.EnterpriseEmployeeAssignmentReference{{DepartmentID: &oldID}},
		Add:    []contracts.EnterpriseEmployeeAssignmentReference{{DepartmentID: &newID}},
	}
	for _, period := range []string{"current", ""} {
		repo := &assignmentRecorder{period: period}
		service := WorkspaceAssignments{Repo: repo}
		if err := service.Apply(context.Background(), "tenant", "employee", input); err != nil {
			t.Fatal(err)
		}
		if len(repo.directory) != 2 || repo.directory[0] != oldID.String() || repo.directory[1] != "+"+newID.String() {
			t.Fatal(repo.directory)
		}
		if period == "" {
			if len(repo.work) != 0 {
				t.Fatal(repo.work)
			}
		} else if len(repo.work) != 2 || repo.work[0] != period+repo.directory[0] || repo.work[1] != period+repo.directory[1] {
			t.Fatal(repo.work)
		}
	}
}
