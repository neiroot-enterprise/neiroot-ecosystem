package main

import "testing"

func TestDeclineDestination(t *testing.T) {
	const id = "02020202-0101-4011-8123-123456789abc"
	const path = "/account/notifications/invitation-declined/" + id + "/" + id
	for _, valid := range []string{"/invite", path, "/"} {
		if loginDestination(valid) != valid {
			t.Fatal(valid)
		}
	}
	for _, invalid := range []string{"//example.test" + path, path + "/..", path + "?x=1", path + "#other", path + "/", path[:len(path)-1], "/account/notifications", "https://example.test/"} {
		if loginDestination(invalid) != "/" {
			t.Fatal(invalid)
		}
	}
}
