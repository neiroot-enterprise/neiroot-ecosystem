package platform

import "net/url"

func EmployeeInvitationURL(base string, workspace bool, tenant, token string) string {
	if !workspace {
		return base + "/invite#token=" + token
	}
	return base + "/invite#" + url.Values{"enterpriseId": {tenant}, "token": {token}}.Encode()
}
