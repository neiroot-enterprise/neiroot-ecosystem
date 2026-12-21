package application

import (
	"context"
	"reflect"
)

// Transfer identifies one operation across two workspaces. Reusing an operation
// ID with different assignments must be rejected by the persistence adapter.
type Transfer struct {
	ID               string
	KeepSource       bool
	SourceEnterprise string
	SourceEmployee   string
	SourceDepartment string
	TargetEnterprise string
	TargetDepartment string
	// Empty SourcePeriod denotes a legacy department command.
	SourcePeriod         string                `json:",omitempty"`
	ExpectedTargetPeriod string                `json:",omitempty"`
	Placements           []EmploymentPlacement `json:",omitempty"`
}

func (t Transfer) Equal(other Transfer) bool { return reflect.DeepEqual(t, other) }

type TransferState string

const (
	TransferAwaitingInvitation TransferState = "awaiting_invitation"
	TransferAwaitingAccount    TransferState = "awaiting_account"
	TransferTargetAssigned     TransferState = "target_assigned"
	TransferStopped            TransferState = "stopped"
	TransferCompleted          TransferState = "completed"
)

// TransferWorkspaces owns the transaction boundaries. PrepareTarget must check
// both enterprises' permissions and atomically record the operation with the
// target assignment. An assignment present before this operation is a conflict.
// CompleteSource must archive the source and record completion atomically.
type TransferWorkspaces interface {
	PrepareTarget(context.Context, string, Transfer) (TransferState, error)
	CompleteSource(context.Context, string, Transfer) error
}

type WorkspaceTransfers struct {
	Workspaces TransferWorkspaces
}

func (s WorkspaceTransfers) Advance(ctx context.Context, actor string, transfer Transfer) (TransferState, error) {
	state, err := s.Workspaces.PrepareTarget(ctx, actor, transfer)
	if err != nil || state != TransferTargetAssigned {
		return state, err
	}
	if err := s.Workspaces.CompleteSource(ctx, actor, transfer); err != nil {
		return TransferTargetAssigned, err
	}
	return TransferCompleted, nil
}

// ContinueTransfer identifies an explicit decision to finish the recorded source period.
type ContinueTransfer struct {
	Executor, Key string
	Version       int
}
