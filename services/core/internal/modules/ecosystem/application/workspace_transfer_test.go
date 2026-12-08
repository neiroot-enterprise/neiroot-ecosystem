package application

import (
	"context"
	"errors"
	"testing"
)

type transferWorkspaces struct {
	state       TransferState
	targetError error
	sourceError error
	sourceCalls int
}

func (w *transferWorkspaces) PrepareTarget(context.Context, string, Transfer) (TransferState, error) {
	return w.state, w.targetError
}

func (w *transferWorkspaces) CompleteSource(context.Context, string, Transfer) error {
	w.sourceCalls++
	if w.sourceError == nil {
		w.state = TransferCompleted
	}
	return w.sourceError
}

func TestTransferKeepsSourceUntilTargetIsAssigned(t *testing.T) {
	failure := errors.New("target assignment already exists")
	for _, tc := range []struct {
		name  string
		state TransferState
		err   error
	}{
		{name: "awaits invitation", state: TransferAwaitingInvitation},
		{name: "target conflict", err: failure},
	} {
		t.Run(tc.name, func(t *testing.T) {
			workspaces := &transferWorkspaces{state: tc.state, targetError: tc.err}
			result, err := (WorkspaceTransfers{Workspaces: workspaces}).Advance(context.Background(), "lead", Transfer{ID: "one"})
			if result != tc.state || !errors.Is(err, tc.err) || workspaces.sourceCalls != 0 {
				t.Fatalf("state=%q, error=%v, source calls=%d", result, err, workspaces.sourceCalls)
			}
		})
	}
}

func TestTransferResumesAfterSourceFailure(t *testing.T) {
	failure := errors.New("source workspace unavailable")
	workspaces := &transferWorkspaces{state: TransferTargetAssigned, sourceError: failure}
	service := WorkspaceTransfers{Workspaces: workspaces}
	transfer := Transfer{ID: "one"}
	state, err := service.Advance(context.Background(), "lead", transfer)
	if state != TransferTargetAssigned || !errors.Is(err, failure) {
		t.Fatalf("state=%q, error=%v", state, err)
	}
	workspaces.sourceError = nil
	for range 2 {
		state, err = service.Advance(context.Background(), "lead", transfer)
		if state != TransferCompleted || err != nil {
			t.Fatalf("state=%q, error=%v", state, err)
		}
	}
	if workspaces.sourceCalls != 2 {
		t.Fatalf("source calls=%d, want 2", workspaces.sourceCalls)
	}
}
