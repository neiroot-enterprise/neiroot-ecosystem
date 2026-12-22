package domain

type Restrictions struct {
	Manual, Automatic bool
	Version           int
}

func (r Restrictions) Suspended() bool { return r.Manual || r.Automatic }

func (r Restrictions) Action() string {
	if r.Manual {
		return "resume"
	}
	if r.Automatic {
		return ""
	}
	return "suspend"
}

func CanControlAccess(owner, manager, self, targetOwner bool, target Role) bool {
	return !self && !targetOwner && (owner && target == Admin || manager && target == User)
}
