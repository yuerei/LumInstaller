package main

import (
	"net/http"
	"testing"
)

func TestCompareSemver(t *testing.T) {
	cases := []struct {
		a, b string
		want int
	}{
		{"0.2.0", "0.1.0", 1},
		{"0.1.0", "0.2.0", -1},
		{"1.0.0", "1.0.0", 0},
		{"v1.2.3", "1.2.3", 0},
		{"V1.2.3", "1.2.3", 0},
		{"1.10.0", "1.9.0", 1}, // numeric, not lexical
		{"1.0.1", "1.0.0", 1},
		{"2.0.0", "1.9.9", 1},
		{"1.2.0-beta", "1.2.0", 0}, // pre-release suffix ignored
		{"0.1.0", "0.1", 0},        // missing patch treated as 0
		{"0.4.2.1", "0.4.1.9", 1},  // 4-part version preserves patch digit
		{"0.4.0.1", "0.4.0", 0},    // 4th part ignored cleanly
	}
	for _, c := range cases {
		if got := compareSemver(c.a, c.b); got != c.want {
			t.Errorf("compareSemver(%q,%q)=%d, want %d", c.a, c.b, got, c.want)
		}
	}
}

func TestNormalizeVersion(t *testing.T) {
	if got := normalizeVersion("  v1.2.3 "); got != "1.2.3" {
		t.Errorf("normalizeVersion = %q, want 1.2.3", got)
	}
	if got := normalizeVersion("  V2.4.0 "); got != "2.4.0" {
		t.Errorf("normalizeVersion(V) = %q, want 2.4.0", got)
	}
}

func TestCheckForUpdate_PairsMatchingExeAndSha256(t *testing.T) {
	releaseJSON := `{
		"tag_name": "V9.9.9",
		"html_url": "https://github.com/yuerei/LumInstaller/releases/tag/V9.9.9",
		"body": "Release notes",
		"draft": false,
		"prerelease": false,
		"assets": [
			{"name": "UnrelatedTool.exe", "browser_download_url": "https://github.com/yuerei/LumInstaller/releases/download/V9.9.9/UnrelatedTool.exe"},
			{"name": "LumInstaller.exe", "browser_download_url": "https://github.com/yuerei/LumInstaller/releases/download/V9.9.9/LumInstaller.exe"},
			{"name": "LUMINSTALLER.EXE.SHA256", "browser_download_url": "https://github.com/yuerei/LumInstaller/releases/download/V9.9.9/LUMINSTALLER.EXE.SHA256"}
		]
	}`
	tlsSrv := withTestTLSServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(releaseJSON))
	}))

	prevURL := releasesAPIURL
	releasesAPIURL = tlsSrv.URL + "/releases/latest"
	t.Cleanup(func() { releasesAPIURL = prevURL })

	app := &App{}
	info, err := app.CheckForUpdate()
	if err != nil {
		t.Fatalf("CheckForUpdate: %v", err)
	}
	if !info.Available || info.Latest != "9.9.9" {
		t.Fatalf("expected update 9.9.9 available, got %+v", info)
	}
	if info.ExeURL != "https://github.com/yuerei/LumInstaller/releases/download/V9.9.9/LumInstaller.exe" {
		t.Errorf("ExeURL = %q", info.ExeURL)
	}
	if info.Sha256URL != "https://github.com/yuerei/LumInstaller/releases/download/V9.9.9/LUMINSTALLER.EXE.SHA256" {
		t.Errorf("Sha256URL = %q", info.Sha256URL)
	}
}

func TestCheckForUpdate_DoesNotPairMismatchedSha256(t *testing.T) {
	releaseJSON := `{
		"tag_name": "v9.9.9",
		"html_url": "https://github.com/yuerei/LumInstaller/releases/tag/v9.9.9",
		"draft": false,
		"prerelease": false,
		"assets": [
			{"name": "LumInstaller.exe", "browser_download_url": "https://github.com/yuerei/LumInstaller/releases/download/v9.9.9/LumInstaller.exe"},
			{"name": "OtherBinary.exe.sha256", "browser_download_url": "https://github.com/yuerei/LumInstaller/releases/download/v9.9.9/OtherBinary.exe.sha256"}
		]
	}`
	tlsSrv := withTestTLSServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(releaseJSON))
	}))

	prevURL := releasesAPIURL
	releasesAPIURL = tlsSrv.URL + "/releases/latest"
	t.Cleanup(func() { releasesAPIURL = prevURL })

	app := &App{}
	info, err := app.CheckForUpdate()
	if err != nil {
		t.Fatalf("CheckForUpdate: %v", err)
	}
	if info.ExeURL == "" {
		t.Errorf("expected ExeURL to be populated")
	}
	if info.Sha256URL != "" {
		t.Errorf("mismatched sidecar must not be paired, got Sha256URL=%q", info.Sha256URL)
	}
}

func TestCheckForUpdate_SkipsDraftAndPrerelease(t *testing.T) {
	for _, body := range []string{
		`{"tag_name":"v9.9.9","draft":true,"prerelease":false}`,
		`{"tag_name":"v9.9.9","draft":false,"prerelease":true}`,
	} {
		tlsSrv := withTestTLSServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_, _ = w.Write([]byte(body))
		}))
		prevURL := releasesAPIURL
		releasesAPIURL = tlsSrv.URL + "/releases/latest"
		app := &App{}
		info, err := app.CheckForUpdate()
		releasesAPIURL = prevURL
		if err != nil {
			t.Fatalf("CheckForUpdate: %v", err)
		}
		if info.Available {
			t.Errorf("draft/prerelease should not report Available=true: %+v", info)
		}
	}
}
