package main

// The local web server (127.0.0.1 only): Dota posts GSI updates to /gsi, and
// the status page at / shows the pairing code, QR and health checks.

import (
	"crypto/subtle"
	"embed"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"html/template"
	"io"
	"log"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

//go:embed icon.png
var iconPNG []byte // same rune icon as the site and the app (docs/icon-192.png)

// The site's fonts, in the program so the page looks right without internet (licenses: helper/fonts)
//
//go:embed fonts/*.woff2
var fonts embed.FS

const siteURL = "https://itemancer.github.io/"

type Helper struct {
	mu       sync.Mutex
	cfg      *Config
	cfgFile  string
	port     int
	relay    string
	dota     string // Dota folder, "" if not found
	dotaErr  string
	csrf     string // per-run token for the status page's buttons
	last     *State // last state received from Dota
	sent     *State // last state sent to the relay
	lastGSI  time.Time
	lastSend time.Time
	sendErr  string
	parsed   map[string]bool // match ids already sent to OpenDota for parsing
	wake     chan struct{}
	pairFn   func(base string) (string, string, error)
	putFn    func(base, code, key string, s State) error
	parseFn  func(matchID string) error
	exitFn   func() // stops the program (tests replace it)
	minGap   time.Duration
}

func newHelper(cfg *Config, cfgFile string, port int) *Helper {
	h := &Helper{cfg: cfg, cfgFile: cfgFile, port: port, relay: relayURL, csrf: randomHex(16),
		parsed: map[string]bool{}, wake: make(chan struct{}, 1),
		pairFn: pair, putFn: putState, parseFn: requestParse, minGap: 2 * time.Second,
		exitFn: func() { os.Exit(0) }}
	if cfg.Relay != "" {
		h.relay = cfg.Relay
	}
	return h
}

// localOnly blocks requests whose Host is not this helper (DNS-rebinding guard):
// a web page elsewhere cannot use your browser to talk to the helper.
func (h *Helper) localOnly(next http.HandlerFunc) http.HandlerFunc {
	ok := map[string]bool{fmt.Sprintf("127.0.0.1:%d", h.port): true, fmt.Sprintf("localhost:%d", h.port): true}
	return func(w http.ResponseWriter, r *http.Request) {
		if !ok[r.Host] {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		next(w, r)
	}
}

func (h *Helper) routes() *http.ServeMux {
	m := http.NewServeMux()
	m.HandleFunc("/gsi", h.localOnly(h.handleGSI))
	m.HandleFunc("/", h.localOnly(h.handleStatus))
	m.HandleFunc("/status.json", h.localOnly(h.handleStatusJSON))
	m.HandleFunc("/action", h.localOnly(h.handleAction))
	m.HandleFunc("/icon.png", h.localOnly(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		w.Write(iconPNG)
	}))
	m.HandleFunc("/fonts/", h.localOnly(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "max-age=86400") // the page loads again every 10 seconds
		http.FileServer(http.FS(fonts)).ServeHTTP(w, r)
	}))
	return m
}

// handleGSI receives Dota's updates. Wrong or missing token = ignored.
func (h *Helper) handleGSI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST only", http.StatusMethodNotAllowed)
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		http.Error(w, "read error", http.StatusBadRequest)
		return
	}
	var p gsiPayload
	if err := json.Unmarshal(body, &p); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	if subtle.ConstantTimeCompare([]byte(p.Auth.Token), []byte(h.cfg.GSIToken)) != 1 {
		http.Error(w, "bad token", http.StatusForbidden)
		return
	}
	h.mu.Lock()
	s := toState(&p, h.last)
	h.last, h.lastGSI = &s, time.Now()
	h.mu.Unlock()
	select { // wake the sender; it always sends the newest state
	case h.wake <- struct{}{}:
	default:
	}
	w.WriteHeader(http.StatusOK)
}

// sender runs forever: at most one send per minGap, only when shouldSend says so.
func (h *Helper) sender(stop <-chan struct{}) {
	tick := time.NewTicker(15 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-stop:
			return
		case <-h.wake:
		case <-tick.C:
		}
		h.sendOnce()
		time.Sleep(h.minGap)
	}
}

// ensureCode pairs with the relay now if there is no code yet, so the helper can open the site's
// Live tab already paired on the very first start (before Dota has sent anything).
func (h *Helper) ensureCode() {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.cfg.Code != "" {
		return
	}
	code, key, err := h.pairFn(h.relay)
	if err != nil {
		h.sendErr = "pairing failed: " + err.Error()
		return
	}
	h.cfg.Code, h.cfg.Key = code, key
	saveConfig(h.cfgFile, h.cfg)
}

func (h *Helper) sendOnce() {
	h.mu.Lock()
	if h.last == nil || !shouldSend(h.sent, *h.last, time.Since(h.lastSend)) {
		h.mu.Unlock()
		return
	}
	s := *h.last
	if h.cfg.Code == "" {
		code, key, err := h.pairFn(h.relay)
		if err != nil {
			h.sendErr = "pairing failed: " + err.Error()
			h.mu.Unlock()
			return
		}
		h.cfg.Code, h.cfg.Key = code, key
		saveConfig(h.cfgFile, h.cfg)
	}
	code, key := h.cfg.Code, h.cfg.Key
	h.mu.Unlock()

	err := h.putFn(h.relay, code, key, s)
	h.mu.Lock()
	defer h.mu.Unlock()
	switch {
	case err == errExpired: // unused for 30 days: get a new code (the phone pairs again)
		h.cfg.Code, h.cfg.Key = "", ""
		saveConfig(h.cfgFile, h.cfg)
		h.sendErr = "pairing expired; a new code will be made"
	case err != nil:
		h.sendErr = err.Error()
	default:
		h.sent, h.lastSend, h.sendErr = &s, time.Now(), ""
	}
	// When a match ends, ask OpenDota to parse it (once per match)
	if s.Phase == "postgame" && s.MatchID != "" && !h.parsed[s.MatchID] {
		h.parsed[s.MatchID] = true
		go func(id string) {
			if err := h.parseFn(id); err != nil {
				log.Printf("parse request for %s failed: %v", id, err)
			}
		}(s.MatchID)
	}
}

type status struct {
	DotaPath   string `json:"dota_path"`
	DotaErr    string `json:"dota_error,omitempty"`
	CfgWritten bool   `json:"cfg_written"`
	Code       string `json:"code"`
	PhoneLink  string `json:"phone_link"`
	PCLink     string `json:"pc_link"` // the site in this PC's browser (normal layout), paired when there is a code
	LastGSI    string `json:"last_gsi"`
	LastSend   string `json:"last_send"`
	SendErr    string `json:"send_error,omitempty"`
	Phase      string `json:"phase"`
	Hero       string `json:"hero"`
	MatchID    string `json:"match_id"`
}

func ago(t time.Time) string {
	if t.IsZero() {
		return "never"
	}
	return time.Since(t).Round(time.Second).String() + " ago"
}

func (h *Helper) status() status {
	h.mu.Lock()
	defer h.mu.Unlock()
	s := status{DotaPath: h.dota, DotaErr: h.dotaErr, CfgWritten: h.dota != "", Code: h.cfg.Code,
		LastGSI: ago(h.lastGSI), LastSend: ago(h.lastSend), SendErr: h.sendErr}
	s.PCLink = siteURL
	if s.Code != "" {
		s.PhoneLink = siteURL + "?src=app#live=" + s.Code
		s.PCLink = siteURL + "#live=" + s.Code
	}
	if h.last != nil {
		s.Phase, s.Hero, s.MatchID = h.last.Phase, strings.TrimPrefix(h.last.Hero, "npc_dota_hero_"), h.last.MatchID
	}
	return s
}

func (h *Helper) handleStatusJSON(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(h.status())
}

// handleAction: buttons on the status page. Needs the per-run token from the page.
func (h *Helper) handleAction(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost || subtle.ConstantTimeCompare([]byte(r.FormValue("csrf")), []byte(h.csrf)) != 1 {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	h.mu.Lock()
	switch r.FormValue("do") {
	case "newcode": // forget the pairing; the next update makes a new code
		h.cfg.Code, h.cfg.Key = "", ""
		saveConfig(h.cfgFile, h.cfg)
		h.sent = nil
	case "stop": // there is no window to close (built as a Windows app), so the page stops it
		h.mu.Unlock()
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		fmt.Fprint(w, pageHead+`<title>Itemancer helper stopped</title></head><body><header><img src="`+stoppedIcon()+`" alt=""><h1>Itemancer helper</h1></header><main><h2>The helper has stopped</h2><p>You can close this tab. Start the helper again before your next game.</p></main></body></html>`)
		if f, ok := w.(http.Flusher); ok {
			f.Flush()
		}
		go func() { time.Sleep(300 * time.Millisecond); h.exitFn() }()
		return
	case "remove": // take the helper out of Dota
		if h.dota != "" {
			if err := removeCfg(h.dota); err != nil {
				h.dotaErr = err.Error()
			} else {
				h.dotaErr = "GSI config removed. Click Stop helper; Dota will stop sending updates after a restart."
			}
		}
	}
	h.mu.Unlock()
	select {
	case h.wake <- struct{}{}:
	default:
	}
	http.Redirect(w, r, "/", http.StatusSeeOther)
}

// The look of the site (colors and fonts of docs/index.html).
const pageHead = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
@font-face{font-family:Grenze;font-weight:600;font-display:swap;src:url(/fonts/grenze-latin-600-normal.woff2) format("woff2")}
@font-face{font-family:"Alegreya Sans";font-weight:400;font-display:swap;src:url(/fonts/alegreya-sans-latin-400-normal.woff2) format("woff2")}
@font-face{font-family:"Alegreya Sans";font-weight:700;font-display:swap;src:url(/fonts/alegreya-sans-latin-700-normal.woff2) format("woff2")}
:root{color-scheme:dark;--bg:#2e2823;--deep:#211c18;--panel2:#453c34;--line:#4b4138;--line2:#6b5d50;--text:#f3ece0;--muted:#c0b3a3;--gold:#ffb347;--gold2:#ffd79a;--ok:#a9cf6a;--bad:#ff8468}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:18px/1.45 "Alegreya Sans",system-ui,sans-serif;font-variant-numeric:lining-nums}
header{display:flex;align-items:center;gap:14px;background:var(--deep);padding:12px max(32px,calc((100% - 1016px)/2))}header img{width:36px;height:36px;border-radius:6px}header span{margin-left:auto;color:var(--muted);font-size:16px}
h1,h2{font-family:Grenze,Georgia,serif;font-weight:600;line-height:1.1;margin:0}h1{font-size:30px}h2{font-size:27px}
main{max-width:1080px;margin:0 auto;padding:32px}p{margin:10px 0 0}.ok{color:var(--ok)}.bad{color:var(--bad)}.muted{color:var(--muted);font-size:16px}.path{overflow-wrap:anywhere}
.cols{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 56px}section{border-top:1px solid var(--line);padding:22px 0 30px}.cols>section,.cols>div>section:first-child{border-top:0;padding-top:0}
.btn,button{display:inline-block;border-radius:3px;font:inherit;cursor:pointer}.btn{background:var(--gold);color:var(--deep);font-weight:700;padding:10px 20px;text-decoration:none}.btn:hover{background:var(--gold2)}
button{background:var(--panel2);color:var(--text);border:1px solid var(--line2);padding:7px 14px;font-size:16px}button:hover{border-color:var(--gold2)}:is(a,button):focus-visible{outline:3px solid var(--gold2);outline-offset:2px}
.pair{display:flex;flex-wrap:wrap;gap:16px 28px;align-items:center;margin-top:20px}.code{font:700 38px/1.1 Consolas,ui-monospace,monospace;letter-spacing:4px;color:var(--gold2)}#qr{background:#fff;padding:8px;line-height:0}#qr:empty{display:none}
form{display:inline-block;margin:12px 8px 0 0}
@media (max-width:820px){.cols{grid-template-columns:minmax(0,1fr)}.cols>section{border-top:1px solid var(--line);padding-top:22px}header,main{padding-left:18px;padding-right:18px}}
</style>`

// The program is gone when the "stopped" page is shown, so its icon travels inside the page.
func stoppedIcon() string {
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(iconPNG)
}

var page = template.Must(template.New("p").Parse(pageHead + `
<title>Itemancer helper</title><link rel="icon" href="/icon.png"><meta http-equiv="refresh" content="10"></head><body>
<header><img src="/icon.png" alt=""><h1>Itemancer helper</h1><span>Version {{.Version}}</span></header>
<main><div class="cols"><div>
<section><h2>1. Dota 2</h2>
{{if .S.DotaPath}}<p class="ok path">Found: {{.S.DotaPath}}</p><p class="muted path">The helper put its file in: cfg/gamestate_integration/` + cfgName + `</p>
{{else}}<p class="bad">{{.S.DotaErr}}</p><p class="muted path">Set "dota_path" in {{.CfgFile}} to your "...\dota 2 beta\game\dota" folder, then restart the helper.</p>{{end}}</section>
<section><h2>2. Your game</h2>
{{if eq .S.LastGSI "never"}}<p class="bad">Nothing received from Dota yet.</p>
<p><b>Fully restart Dota:</b> exit the game completely (not just the match), then start it again. Dota reads the file only when it starts. Then start a match or a bot game.</p>
{{else}}<p class="ok">Last update from Dota: {{.S.LastGSI}}</p><p>Phase: {{.S.Phase}} {{if .S.Hero}}· Hero: {{.S.Hero}}{{end}} {{if .S.MatchID}}· Match {{.S.MatchID}}{{end}}</p>{{end}}</section>
</div><section><h2>3. This PC or your phone</h2>
<p style="margin-top:16px"><a class="btn" href="{{.S.PCLink}}" target="_blank" rel="noopener">Open Itemancer in this browser</a></p>{{if .S.Code}}<p class="muted">It opens the Live tab, already connected.</p>
<div class="pair"><div id="qr"></div><div><p class="muted" style="margin:0">Pairing code</p><div class="code">{{.S.Code}}</div></div></div>
<p class="muted">On your phone, scan the QR code with the camera, or open the Live tab of the site and type the code.</p>
<p class="muted">Last sent: {{.S.LastSend}}{{if .S.SendErr}} · <span class="bad">{{.S.SendErr}}</span>{{end}}</p>
<script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"></script>
<script>try{new QRCode(document.getElementById('qr'),{text:{{.S.PhoneLink}},width:150,height:150})}catch(e){}</script>
{{else}}<p class="muted">A pairing code appears after the first update from Dota (fully restart Dota and start a game).</p>{{end}}</section></div>
<section><h2>Options</h2>
<form method="post" action="/action"><input type="hidden" name="csrf" value="{{.CSRF}}"><input type="hidden" name="do" value="newcode"><button>New pairing code</button></form>
<form method="post" action="/action"><input type="hidden" name="csrf" value="{{.CSRF}}"><input type="hidden" name="do" value="remove"><button>Remove from Dota</button></form>
<form method="post" action="/action"><input type="hidden" name="csrf" value="{{.CSRF}}"><input type="hidden" name="do" value="stop"><button>Stop helper</button></form>
<p class="muted">The helper only reads what Dota's Game State Integration sends about your own hero. It never reads game memory or presses keys. Sent to the relay: hero, items, level, skills, KDA, gold and the match id. Never your name or Steam id.</p></section>
</main></body></html>`))

func (h *Helper) handleStatus(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/" {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	page.Execute(w, map[string]any{"S": h.status(), "CSRF": h.csrf, "CfgFile": h.cfgFile, "Version": version})
}
