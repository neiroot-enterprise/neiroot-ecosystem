package application

// EmploymentPlacement identifies a live placement in an open work period.
type EmploymentPlacement struct {
	ID, Department, Position string
}

type EmploymentFacts struct {
	Period     string
	Placements []EmploymentPlacement
}
