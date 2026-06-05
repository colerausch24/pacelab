import { useState, useEffect, useCallback, useRef } from "react";

// ─── Constants ───────────────────────────────────────────────────────────────

const STRATEGIES = {
  even:         { label: "Even Effort",        desc: "Steady pace adjusted for elevation",           color: "#60a5fa" },
  negative:     { label: "Negative Split",     desc: "Conservative first half, faster second",       color: "#34d399" },
  conservative: { label: "Conservative Start", desc: "Easy open, build into goal pace",              color: "#fbbf24" },
  aggressive:   { label: "Aggressive",         desc: "Bank time early, hold on late",                color: "#f87171" },
};

const FUEL_STRATEGIES = {
  conservative: { label: "Conservative", desc: "Fewer, larger hits — easier on GI",    interval: 55, color: "#fbbf24" },
  standard:     { label: "Standard",     desc: "Every ~45 min, classic marathon plan", interval: 45, color: "#60a5fa" },
  aggressive:   { label: "Aggressive",   desc: "Frequent small doses, max carb intake",interval: 30, color: "#f87171" },
};

const DISTANCES = [
  { label: "5K",           miles: 3.1072  },
  { label: "10K",          miles: 6.2137  },
  { label: "Half",         miles: 13.1094 },
  { label: "Marathon",     miles: 26.2188 },
  { label: "50K",          miles: 31.0686 },
  { label: "Custom",       miles: null    },
];

const FITNESS_LEVELS = ["Just getting started", "Recreational runner", "Competitive age grouper", "Elite / sub-elite"];
const RACE_GOALS     = ["Just finish", "PR", "Comfortable strong effort", "Podium / age group win"];
const HEAT_TOLERANCE = ["Struggle in heat", "Average", "Handle it well"];
const TAPER_STATUS   = ["Full taper (race week)", "Mid taper", "No taper / training race"];

// ─── Utilities ───────────────────────────────────────────────────────────────

const fmt = {
  pace(s) {
    if (!s || s <= 0) return "--:--";
    const m = Math.floor(s / 60), sc = Math.round(s % 60);
    return `${m}:${sc.toString().padStart(2,"0")}`;
  },
  time(s) {
    if (!s || s <= 0) return "--";
    const h = Math.floor(s/3600), m = Math.floor((s%3600)/60), sc = Math.round(s%60);
    return h > 0 ? `${h}:${m.toString().padStart(2,"0")}:${sc.toString().padStart(2,"0")}` : `${m}:${sc.toString().padStart(2,"0")}`;
  },
  parseTime(str) {
    const p = str.split(":").map(Number);
    if (p.some(isNaN)) return null;
    if (p.length === 3) return p[0]*3600 + p[1]*60 + p[2];
    if (p.length === 2) return p[0]*60 + p[1];
    return null;
  },
};

function stratMultipliers(strategy, n) {
  return Array.from({length: n}, (_,i) => {
    const p = i / n;
    switch(strategy) {
      case "negative":     return p < 0.5 ? 1.03 : 0.97;
      case "conservative": return p<0.15 ? 1.06 : p<0.4 ? 1.02 : p<0.75 ? 0.99 : 0.97;
      case "aggressive":   return p<0.3 ? 0.96 : p<0.6 ? 0.99 : 1.05;
      default:             return 1.0;
    }
  });
}

function elevProfile(seed, miles) {
  const n = Math.ceil(miles) * 4;
  let e = 200 + (seed % 300);
  return Array.from({length: n}, (_,i) => {
    e = Math.max(0, e + (Math.sin(i*0.7+seed*0.1)*40 + Math.sin(i*0.3+seed*0.5)*80)*0.3);
    return Math.round(e);
  });
}

function elevFactor(profile, mi, total) {
  if (!profile.length) return 1;
  const s = Math.floor((mi/total)*profile.length);
  const e2 = Math.floor(((mi+1)/total)*profile.length);
  const sl = profile.slice(s, Math.min(e2, profile.length));
  if (sl.length < 2) return 1;
  const gain = sl[sl.length-1] - sl[0];
  return Math.max(0.85, Math.min(1.25, gain > 0 ? 1+(gain/100)*0.022 : 1+(gain/100)*0.008));
}

function callClaude(system, userMsg, onChunk, apiKey) {
  return fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(apiKey ? { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" } : {}) },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1000,
      stream: true,
      system,
      messages: [{ role: "user", content: userMsg }],
    }),
  }).then(async res => {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let full = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = dec.decode(value);
      const lines = chunk.split("\n").filter(l => l.startsWith("data: "));
      for (const line of lines) {
        try {
          const d = JSON.parse(line.slice(6));
          if (d.type === "content_block_delta" && d.delta?.text) {
            full += d.delta.text;
            onChunk(full);
          }
        } catch {}
      }
    }
    return full;
  });
}

// ─── Sub-components ──────────────────────────────────────────────────────────

function ElevChart({ profile, miles }) {
  if (!profile.length) return null;
  const W=560, H=90, mn=Math.min(...profile), mx=Math.max(...profile), rng=mx-mn||1;
  const pts = profile.map((v,i) => `${(i/(profile.length-1))*W},${H-((v-mn)/rng)*(H-14)-7}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{width:"100%",height:80,display:"block"}}>
      <defs>
        <linearGradient id="eg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#34d399" stopOpacity=".4"/>
          <stop offset="100%" stopColor="#34d399" stopOpacity=".02"/>
        </linearGradient>
      </defs>
      <polygon points={`0,${H} ${pts} ${W},${H}`} fill="url(#eg)"/>
      <polyline points={pts} fill="none" stroke="#34d399" strokeWidth="1.5" strokeLinejoin="round"/>
      <text x="3" y="12" fill="#4b5563" fontSize="8" fontFamily="monospace">{mx}ft</text>
      <text x="3" y={H-2} fill="#4b5563" fontSize="8" fontFamily="monospace">{mn}ft</text>
    </svg>
  );
}

function WeatherWidget({ w }) {
  if (!w) return null;
  const hot = w.temp > 65, cold = w.temp < 40, humid = w.humidity > 70;
  const tc = hot ? "#f87171" : cold ? "#60a5fa" : "#34d399";
  const hc = humid ? "#fbbf24" : "#9ca3af";
  const stress = (w.temp>60?(w.temp-60)*0.5:0) + (w.humidity>50?(w.humidity-50)*0.15:0);
  const impact = stress>15 ? `+${Math.round(stress*1.5)}–${Math.round(stress*2.5)} sec/mi` : "Minimal";
  const sc = stress>15?"#f87171":stress>8?"#fbbf24":"#34d399";
  const label = hot?"🔥 Hot":cold&&w.temp<32?"🧊 Freezing":cold?"❄️ Cold":"✅ Ideal";
  return (
    <div style={{marginTop:14,borderTop:"1px solid rgba(255,255,255,0.06)",paddingTop:14}}>
      <div style={{fontSize:9,color:"#6b7280",textTransform:"uppercase",letterSpacing:2,marginBottom:10}}>Race Day Weather (Historical Avg)</div>
      <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
        <div style={{flex:1,minWidth:80,background:`${tc}10`,border:`1px solid ${tc}33`,borderRadius:8,padding:"10px 12px"}}>
          <div style={{fontSize:9,color:"#6b7280",letterSpacing:1,textTransform:"uppercase",marginBottom:2}}>Temp</div>
          <div style={{fontSize:26,fontFamily:"'Bebas Neue',sans-serif",letterSpacing:2,color:tc}}>{w.temp}°<span style={{fontSize:11,color:"#6b7280"}}>F</span></div>
          <div style={{fontSize:10,color:tc,marginTop:1}}>{label}</div>
        </div>
        <div style={{flex:1,minWidth:80,background:humid?"rgba(251,191,36,0.08)":"rgba(255,255,255,0.03)",border:`1px solid ${hc}33`,borderRadius:8,padding:"10px 12px"}}>
          <div style={{fontSize:9,color:"#6b7280",letterSpacing:1,textTransform:"uppercase",marginBottom:2}}>Humidity</div>
          <div style={{fontSize:26,fontFamily:"'Bebas Neue',sans-serif",letterSpacing:2,color:hc}}>{w.humidity}%</div>
          <div style={{fontSize:10,color:hc,marginTop:1}}>{w.humidity>80?"💧 Very Humid":w.humidity>70?"💧 Humid":w.humidity>50?"Moderate":"Dry"}</div>
        </div>
        <div style={{flex:2,minWidth:140,background:"rgba(255,255,255,0.03)",border:"1px solid rgba(255,255,255,0.07)",borderRadius:8,padding:"10px 12px"}}>
          <div style={{fontSize:9,color:"#6b7280",letterSpacing:1,textTransform:"uppercase",marginBottom:6}}>Pace Impact</div>
          <div style={{fontSize:13,color:sc,marginBottom:3}}>{stress>15?"Expect slowdown":stress>8?"Slight adjustment advised":"Good racing conditions"}</div>
          <div style={{fontSize:11,color:"#6b7280"}}>Est: <span style={{color:sc}}>{impact}</span></div>
          {w.notes && <div style={{fontSize:10,color:"#6b7280",marginTop:4,fontStyle:"italic"}}>{w.notes}</div>}
        </div>
      </div>
    </div>
  );
}

function FuelPlan({ goalSec, fuelStrat, miles, profile }) {
  if (!goalSec || miles < 6) return null;
  const s = FUEL_STRATEGIES[fuelStrat];
  const intervalSec = s.interval * 60;

  // Pre-race timeline
  const preRace = [
    { time: "Night before", title: "Carb Load", detail: miles >= 13 ? "400–600g carbs. Pasta, rice, bread. Avoid anything new." : "Normal meal, slightly carb-heavy. Nothing fancy." },
    { time: "3–4 hrs before", title: "Race Morning Meal", detail: "300–400 cal. Toast, banana, oats, or bagel with PB. Coffee if that's your routine." },
    { time: "60 min before", title: "Top Off", detail: "1 gel or 25g carbs. Start your hydration. No big meals." },
    { time: "15 min before", title: "Final Gel", detail: miles >= 13 ? "Caffeinated gel if using caffeine strategy. Sip water." : "Optional — only if you feel you need it." },
  ];

  // On-course hits
  const hits = [];
  for (let t = intervalSec; t < goalSec - 600; t += intervalSec) {
    const pct = t / goalSec;
    hits.push({ time: t, mile: (pct * miles).toFixed(1), pct });
  }

  return (
    <div>
      <div style={{fontSize:11,color:"#6b7280",textTransform:"uppercase",letterSpacing:2,marginBottom:14}}>Pre-Race Fueling</div>
      <div style={{display:"flex",flexDirection:"column",gap:6,marginBottom:20}}>
        {preRace.map((p,i) => (
          <div key={i} style={{display:"flex",gap:12,alignItems:"flex-start"}}>
            <div style={{minWidth:110,fontSize:10,color:"#6b7280",paddingTop:2}}>{p.time}</div>
            <div style={{flex:1,background:"rgba(255,255,255,0.03)",border:"1px solid rgba(255,255,255,0.06)",borderRadius:6,padding:"8px 12px"}}>
              <div style={{fontSize:12,color:"#e5e7eb",marginBottom:2}}>{p.title}</div>
              <div style={{fontSize:11,color:"#6b7280"}}>{p.detail}</div>
            </div>
          </div>
        ))}
      </div>

      <div style={{fontSize:11,color:"#6b7280",textTransform:"uppercase",letterSpacing:2,marginBottom:10}}>On-Course Fueling — <span style={{color:s.color}}>{s.label}</span></div>
      <div style={{fontSize:11,color:"#6b7280",marginBottom:10}}>{s.desc} · every {s.interval} min</div>
      <div style={{position:"relative",height:44,background:"rgba(255,255,255,0.02)",borderRadius:8,border:"1px solid rgba(255,255,255,0.05)"}}>
        <div style={{position:"absolute",top:"50%",left:8,right:8,height:1,background:"rgba(255,255,255,0.05)",transform:"translateY(-50%)"}}/>
        {hits.map((h,i) => (
          <div key={i} style={{position:"absolute",left:`${h.pct*100}%`,top:"50%",transform:"translate(-50%,-50%)",display:"flex",flexDirection:"column",alignItems:"center",gap:2}}>
            <div style={{width:9,height:9,borderRadius:"50%",background:s.color,boxShadow:`0 0 8px ${s.color}88`}}/>
            <div style={{fontSize:8,color:"#6b7280",whiteSpace:"nowrap",marginTop:12}}>~{fmt.time(h.time)}</div>
          </div>
        ))}
        <div style={{position:"absolute",left:4,top:4,fontSize:8,color:"#4b5563"}}>START</div>
        <div style={{position:"absolute",right:4,top:4,fontSize:8,color:"#4b5563"}}>FINISH</div>
      </div>
      <div style={{marginTop:8,fontSize:11,color:"#6b7280"}}>{hits.length} gel{hits.length!==1?"s":""} on course · {Math.round(hits.length*25)}–{Math.round(hits.length*30)}g carbs total</div>
    </div>
  );
}

function CoachChat({ raceCtx, profile: runnerProfile, apiKey = "" }) {
  const [msgs, setMsgs] = useState([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [briefingDone, setBriefingDone] = useState(false);
  const [briefingLoading, setBriefingLoading] = useState(false);
  const bottomRef = useRef(null);

  const ctxSummary = JSON.stringify({ race: raceCtx, runner: runnerProfile });

  const systemPrompt = `You are an expert running coach with deep knowledge of race strategy, physiology, and pacing. You are direct, encouraging, and data-driven. You speak like a knowledgeable friend, not a textbook. Keep responses concise — 3-5 sentences max unless a detailed breakdown is truly needed. You have full context of the runner's race:

${ctxSummary}

Always reference their specific race, goal, conditions, and strategy when relevant. If they ask about pacing, reference their actual splits. If they ask about fueling, reference their chosen strategy. Be specific, not generic.`;

  useEffect(() => { bottomRef.current?.scrollIntoView({behavior:"smooth"}); }, [msgs]);

  const generateBriefing = async () => {
    if (briefingLoading || briefingDone) return;
    setBriefingLoading(true);
    const placeholder = { role: "coach", text: "", loading: true };
    setMsgs([placeholder]);

    const prompt = `Give me a concise race day briefing for my upcoming race. Cover: overall strategy approach, key miles to watch, when to push and when to hold back, and one mental cue to carry with me. Keep it punchy — like a pre-race talk, not an essay.`;

    try {
      await callClaude(systemPrompt, prompt, (partial) => {
        setMsgs([{ role: "coach", text: partial, loading: true }]);
      });
      setMsgs(m => [{ ...m[0], loading: false }]);
      setBriefingDone(true);
    } catch(e) {
      setMsgs([{ role: "coach", text: "Couldn't connect to coach right now. Try again.", loading: false }]);
    }
    setBriefingLoading(false);
  };

  const send = async () => {
    if (!input.trim() || streaming) return;
    const userMsg = input.trim();
    setInput("");
    setStreaming(true);
    setMsgs(m => [...m, { role: "user", text: userMsg }, { role: "coach", text: "", loading: true }]);

    const history = msgs.map(m => ({ role: m.role === "coach" ? "assistant" : "user", content: m.text }));

    try {
      await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(apiKey ? { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" } : {}) },
        body: JSON.stringify({
          model: "claude-sonnet-4-20250514",
          max_tokens: 1000,
          stream: true,
          system: systemPrompt,
          messages: [...history, { role: "user", content: userMsg }],
        }),
      }).then(async res => {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let full = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const lines = dec.decode(value).split("\n").filter(l => l.startsWith("data: "));
          for (const line of lines) {
            try {
              const d = JSON.parse(line.slice(6));
              if (d.type === "content_block_delta" && d.delta?.text) {
                full += d.delta.text;
                setMsgs(m => [...m.slice(0,-1), { role:"coach", text: full, loading: true }]);
              }
            } catch {}
          }
        }
        setMsgs(m => [...m.slice(0,-1), { role:"coach", text: full, loading: false }]);
      });
    } catch {
      setMsgs(m => [...m.slice(0,-1), { role:"coach", text: "Connection error. Try again.", loading: false }]);
    }
    setStreaming(false);
  };

  const hasRaceCtx = raceCtx?.goalSeconds && raceCtx?.miles;

  return (
    <div style={{display:"flex",flexDirection:"column",height:"100%"}}>
      {!hasRaceCtx ? (
        <div style={{flex:1,display:"flex",alignItems:"center",justifyContent:"center",flexDirection:"column",gap:8,opacity:.5}}>
          <div style={{fontSize:24}}>🏃</div>
          <div style={{fontSize:12,color:"#6b7280",textAlign:"center"}}>Set your race and goal time first,<br/>then your coach will be ready.</div>
        </div>
      ) : (
        <>
          {!briefingDone && !briefingLoading && (
            <button onClick={generateBriefing} style={{
              margin:"0 0 14px",padding:"12px 16px",background:"rgba(96,165,250,0.1)",
              border:"1px solid rgba(96,165,250,0.3)",borderRadius:8,color:"#93c5fd",
              fontSize:12,cursor:"pointer",textAlign:"left",
            }}>
              <div style={{fontSize:13,marginBottom:2}}>Get your pre-race briefing</div>
              <div style={{fontSize:11,color:"#6b7280"}}>AI coach will break down your race strategy →</div>
            </button>
          )}
          <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column",gap:10,paddingBottom:4,minHeight:0}}>
            {msgs.map((m,i) => (
              <div key={i} style={{display:"flex",gap:8,flexDirection:m.role==="user"?"row-reverse":"row",alignItems:"flex-start"}}>
                {m.role==="coach" && <div style={{width:24,height:24,borderRadius:"50%",background:"rgba(96,165,250,0.15)",border:"1px solid rgba(96,165,250,0.3)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:12,flexShrink:0}}>🎽</div>}
                <div style={{
                  maxWidth:"85%",padding:"10px 14px",borderRadius:10,fontSize:12,lineHeight:1.6,
                  background:m.role==="user"?"rgba(96,165,250,0.12)":"rgba(255,255,255,0.04)",
                  border:`1px solid ${m.role==="user"?"rgba(96,165,250,0.2)":"rgba(255,255,255,0.07)"}`,
                  color:m.role==="user"?"#93c5fd":"#d1d5db",
                }}>
                  {m.loading && !m.text ? <span style={{opacity:.5}}>Thinking...</span> : m.text}
                  {m.loading && m.text && <span style={{opacity:.4,marginLeft:4}}>▍</span>}
                </div>
              </div>
            ))}
            <div ref={bottomRef}/>
          </div>
          <div style={{display:"flex",gap:8,marginTop:10,paddingTop:10,borderTop:"1px solid rgba(255,255,255,0.06)"}}>
            <input
              value={input}
              onChange={e=>setInput(e.target.value)}
              onKeyDown={e=>e.key==="Enter"&&send()}
              placeholder="Ask your coach anything..."
              disabled={streaming}
              style={{
                flex:1,background:"rgba(255,255,255,0.05)",border:"1px solid rgba(255,255,255,0.1)",
                borderRadius:8,padding:"9px 12px",color:"#e5e7eb",fontSize:12,outline:"none",
                fontFamily:"inherit",opacity:streaming?.7:1,
              }}
            />
            <button onClick={send} disabled={streaming||!input.trim()} style={{
              padding:"9px 14px",background:"#60a5fa",color:"#000",border:"none",
              borderRadius:8,fontSize:12,cursor:"pointer",opacity:streaming||!input.trim()?.5:1,
              fontFamily:"inherit",
            }}>Send</button>
          </div>
        </>
      )}
    </div>
  );
}

// ─── Main App ────────────────────────────────────────────────────────────────

export default function PaceLab({ apiKey = "", onResetKey }) {
  // Race setup
  const [raceName, setRaceName]     = useState("");
  const [raceInfo, setRaceInfo]     = useState(null);
  const [raceSearching, setRaceSearching] = useState(false);
  const [distKey, setDistKey]       = useState("Marathon");
  const [customMi, setCustomMi]     = useState("");
  const [goalTime, setGoalTime]     = useState("3:30:00");
  const [strategy, setStrategy]     = useState("even");
  const [fuelStrat, setFuelStrat]   = useState("standard");
  const [splitView, setSplitView]   = useState("mile");
  const [activeTab, setActiveTab]   = useState("splits");
  const [elevation, setElevation]   = useState([]);
  const [weather, setWeather]       = useState(null);

  // Runner profile
  const [fitness,   setFitness]   = useState(1);
  const [goal,      setGoal]      = useState(1);
  const [heat,      setHeat]      = useState(1);
  const [taper,     setTaper]     = useState(0);
  const [showProfile, setShowProfile] = useState(false);

  const distObj  = DISTANCES.find(d => d.label === distKey);
  const miles    = distKey === "Custom" ? parseFloat(customMi)||0 : distObj?.miles||0;
  const goalSec  = fmt.parseTime(goalTime);
  const basePace = goalSec && miles ? goalSec/miles : 0;

  useEffect(() => {
    if (miles > 0) {
      const seed = raceName ? raceName.split("").reduce((a,c)=>a+c.charCodeAt(0),0) : 42;
      setElevation(elevProfile(seed, miles));
    }
  }, [raceName, miles]);

  const searchRace = useCallback(async () => {
    if (!raceName.trim()) return;
    setRaceSearching(true);
    setRaceInfo(null);
    setWeather(null);
    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method:"POST",
        headers:{"Content-Type":"application/json",...(apiKey?{"x-api-key":apiKey,"anthropic-version":"2023-06-01","anthropic-dangerous-direct-browser-access":"true"}:{})},
        body: JSON.stringify({
          model:"claude-sonnet-4-20250514",
          max_tokens:1000,
          system:`Return ONLY a JSON object, no other text:
{
  "found": true/false,
  "name": "Full race name",
  "location": "City, State",
  "distance": "Marathon" etc,
  "distanceMiles": number,
  "month": number,
  "elevation_gain": number (feet),
  "elevation_loss": number (feet),
  "course_description": "1-2 sentences",
  "avg_temp_f": number,
  "avg_humidity": number,
  "weather_notes": "brief note",
  "difficulty": "flat|rolling|hilly|mountainous",
  "notable_sections": "key sections to know e.g. Newton Hills miles 16-21"
}`,
          messages:[{role:"user",content:`Race: ${raceName}`}],
        }),
      });
      const data = await res.json();
      const txt  = data.content?.find(b=>b.type==="text")?.text||"{}";
      const info = JSON.parse(txt.replace(/```json|```/g,"").trim());
      if (info.found) {
        setRaceInfo(info);
        const closest = DISTANCES.find(d=>d.miles&&Math.abs(d.miles-info.distanceMiles)<1);
        if (closest) setDistKey(closest.label);
        setWeather({temp:info.avg_temp_f, humidity:info.avg_humidity, notes:info.weather_notes});
      } else {
        setRaceInfo({found:false});
      }
    } catch { setRaceInfo({found:false}); }
    setRaceSearching(false);
  }, [raceName]);

  // Build splits
  const splits = (() => {
    if (!goalSec || !miles) return [];
    const mults = stratMultipliers(strategy, Math.ceil(miles));
    let elapsed = 0;
    return Array.from({length:Math.ceil(miles)}, (_,i) => {
      const isLast = (i+1) > miles;
      const frac   = isLast ? miles - i : 1;
      const ef     = elevFactor(elevation, i, miles);
      const pace   = basePace * mults[i] * ef;
      elapsed += pace * frac;
      return { mile: i+1, pace, elapsed, stratMult: mults[i], ef };
    });
  })();

  const segments = (() => {
    if (!splits.length) return [];
    const sz = Math.ceil(miles/5);
    const out = [];
    for (let i=0; i<splits.length; i+=sz) {
      const chunk = splits.slice(i, i+sz);
      out.push({
        label: `Mi ${i+1}–${Math.min(i+sz, Math.floor(miles))}`,
        avgPace: chunk.reduce((a,s)=>a+s.pace,0)/chunk.length,
        elapsed: chunk[chunk.length-1]?.elapsed,
      });
    }
    return out;
  })();

  const elevGain = raceInfo?.elevation_gain || Math.round(elevation.reduce((s,v,i)=>{
    if (!i) return s; const d=v-elevation[i-1]; return d>0?s+d:s;
  },0)*0.25);

  const minPace = splits.length ? Math.min(...splits.map(s=>s.pace)) : 0;
  const maxPace = splits.length ? Math.max(...splits.map(s=>s.pace)) : 0;

  const raceCtx = {
    raceName: raceInfo?.name || raceName,
    location: raceInfo?.location,
    miles, goalSeconds: goalSec, goalTime,
    basePace: fmt.pace(basePace),
    strategy: STRATEGIES[strategy]?.label,
    fuelStrategy: FUEL_STRATEGIES[fuelStrat]?.label,
    elevGain,
    weather,
    courseDescription: raceInfo?.course_description,
    notableSections: raceInfo?.notable_sections,
    difficulty: raceInfo?.difficulty,
  };

  const runnerProfile = {
    fitnessLevel: FITNESS_LEVELS[fitness],
    raceGoal: RACE_GOALS[goal],
    heatTolerance: HEAT_TOLERANCE[heat],
    taperStatus: TAPER_STATUS[taper],
  };

  const TABS = ["splits","elevation","fueling","coach"];

  return (
    <div style={{
      minHeight:"100vh", background:"#080810",
      color:"#e5e7eb",
      fontFamily:"'DM Mono','Fira Code','Courier New',monospace",
      padding:"28px 16px 40px",
    }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Mono:wght@300;400;500&family=Bebas+Neue&display=swap');
        * { box-sizing:border-box; margin:0; padding:0; }
        input,button { font-family:inherit; }
        ::-webkit-scrollbar{width:3px} ::-webkit-scrollbar-thumb{background:#2a2a3a;border-radius:2px}
        .card{background:rgba(255,255,255,0.025);border:1px solid rgba(255,255,255,0.065);border-radius:12px;padding:18px}
        .inp{background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.09);border-radius:7px;padding:9px 13px;color:#e5e7eb;font-size:13px;width:100%;outline:none;transition:border-color .2s}
        .inp:focus{border-color:rgba(96,165,250,.45)}
        .inp:disabled{opacity:.5}
        .pill{cursor:pointer;border-radius:6px;padding:5px 10px;font-size:11px;border:1px solid rgba(255,255,255,0.08);background:rgba(255,255,255,0.03);color:#9ca3af;transition:all .15s}
        .pill.on{border-color:rgba(96,165,250,.35);background:rgba(96,165,250,.1);color:#93c5fd}
        .sbtn{background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.07);border-radius:8px;padding:10px 12px;cursor:pointer;transition:all .15s;text-align:left;width:100%}
        .sbtn.on{border-color:rgba(96,165,250,.35);background:rgba(96,165,250,.08)}
        .tab{cursor:pointer;padding:6px 12px;border-radius:6px;font-size:11px;color:#6b7280;border:none;background:none;transition:all .15s;text-transform:uppercase;letter-spacing:1px}
        .tab.on{background:rgba(255,255,255,0.07);color:#e5e7eb}
        .srow{display:grid;grid-template-columns:44px 1fr 76px 76px;gap:6px;align-items:center;padding:5px 8px;border-radius:5px;font-size:12px}
        .srow:hover{background:rgba(255,255,255,0.025)}
        .pbar{height:3px;border-radius:2px;background:linear-gradient(90deg,#60a5fa,#34d399)}
        .slide{-webkit-appearance:none;appearance:none;width:100%;height:3px;background:rgba(255,255,255,0.1);border-radius:2px;outline:none}
        .slide::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;border-radius:50%;background:#60a5fa;cursor:pointer}
        @keyframes pulse{0%,100%{opacity:1}50%{opacity:.4}}
        .loading{animation:pulse 1.2s infinite}
      `}</style>

      <div style={{maxWidth:780,margin:"0 auto"}}>
        {/* Header */}
        <div style={{marginBottom:28,display:"flex",alignItems:"flex-end",justifyContent:"space-between",flexWrap:"wrap",gap:8}}>
          <div>
            <div style={{fontFamily:"'Bebas Neue',sans-serif",fontSize:44,letterSpacing:5,lineHeight:1,color:"#fff"}}>PACE LAB</div>
            <div style={{fontSize:10,color:"#374151",letterSpacing:4,textTransform:"uppercase",marginTop:3}}>Race Strategy & AI Coach</div>
          </div>
          <div style={{display:"flex",gap:8}}>
            {onResetKey && <button onClick={onResetKey} style={{
              background:"transparent",border:"1px solid rgba(255,255,255,0.06)",
              borderRadius:8,padding:"7px 14px",color:"#4b5563",fontSize:11,cursor:"pointer",
            }}>Change Key</button>}
            <button onClick={()=>setShowProfile(p=>!p)} style={{
              background:"rgba(255,255,255,0.04)",border:"1px solid rgba(255,255,255,0.08)",
              borderRadius:8,padding:"7px 14px",color:"#9ca3af",fontSize:11,cursor:"pointer",
            }}>
              {showProfile?"▲ Runner Profile":"▼ Runner Profile"}
            </button>
          </div>
        </div>

        {/* Runner Profile */}
        {showProfile && (
          <div className="card" style={{marginBottom:14}}>
            <div style={{fontSize:10,color:"#6b7280",textTransform:"uppercase",letterSpacing:2,marginBottom:14}}>Runner Profile</div>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:16}}>
              {[
                { label:"Fitness Level",   opts:FITNESS_LEVELS, val:fitness,   set:setFitness   },
                { label:"Race Goal",        opts:RACE_GOALS,     val:goal,      set:setGoal      },
                { label:"Heat Tolerance",  opts:HEAT_TOLERANCE,  val:heat,      set:setHeat      },
                { label:"Taper Status",    opts:TAPER_STATUS,    val:taper,     set:setTaper     },
              ].map(({label,opts,val,set}) => (
                <div key={label}>
                  <div style={{fontSize:9,color:"#6b7280",textTransform:"uppercase",letterSpacing:1.5,marginBottom:6}}>{label}</div>
                  <div style={{display:"flex",flexDirection:"column",gap:4}}>
                    {opts.map((o,i)=>(
                      <button key={o} onClick={()=>set(i)} style={{
                        background:val===i?"rgba(96,165,250,0.1)":"transparent",
                        border:`1px solid ${val===i?"rgba(96,165,250,0.3)":"rgba(255,255,255,0.05)"}`,
                        borderRadius:5,padding:"5px 10px",color:val===i?"#93c5fd":"#6b7280",
                        fontSize:11,cursor:"pointer",textAlign:"left",
                      }}>{o}</button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Race Search */}
        <div className="card" style={{marginBottom:14}}>
          <div style={{fontSize:10,color:"#6b7280",textTransform:"uppercase",letterSpacing:2,marginBottom:10}}>Race</div>
          <div style={{display:"flex",gap:8}}>
            <input className="inp" placeholder="e.g. Eugene Marathon, Chicago Marathon..." value={raceName}
              onChange={e=>setRaceName(e.target.value)} onKeyDown={e=>e.key==="Enter"&&searchRace()} />
            <button onClick={searchRace} disabled={raceSearching} style={{
              background:"#60a5fa",color:"#000",border:"none",borderRadius:7,
              padding:"9px 18px",fontSize:12,cursor:"pointer",minWidth:72,opacity:raceSearching?.7:1,
            }}>{raceSearching ? <span className="loading">···</span> : "Search"}</button>
          </div>
          {raceInfo?.found && (
            <>
              <div style={{marginTop:12,display:"flex",flexWrap:"wrap",gap:6}}>
                {[
                  ["Location",    raceInfo.location],
                  ["Distance",    raceInfo.distance],
                  ["Elev Gain",   `${raceInfo.elevation_gain}ft`],
                  ["Terrain",     raceInfo.difficulty],
                  ["Typical Mo.", ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][raceInfo.month-1]],
                ].filter(([,v])=>v).map(([l,v])=>(
                  <div key={l} style={{background:"rgba(255,255,255,0.03)",border:"1px solid rgba(255,255,255,0.06)",borderRadius:6,padding:"5px 10px"}}>
                    <div style={{fontSize:8,color:"#4b5563",textTransform:"uppercase",letterSpacing:1}}>{l}</div>
                    <div style={{fontSize:12,marginTop:1}}>{v}</div>
                  </div>
                ))}
              </div>
              {raceInfo.course_description && <div style={{marginTop:8,fontSize:11,color:"#6b7280",fontStyle:"italic"}}>{raceInfo.course_description}</div>}
              {raceInfo.notable_sections && <div style={{marginTop:4,fontSize:11,color:"#fbbf24"}}>⚠ {raceInfo.notable_sections}</div>}
              <WeatherWidget w={weather} />
            </>
          )}
          {raceInfo?.found===false && <div style={{marginTop:8,fontSize:11,color:"#f87171"}}>Race not found — set distance manually below</div>}
        </div>

        {/* Distance + Goal */}
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14,marginBottom:14}}>
          <div className="card">
            <div style={{fontSize:10,color:"#6b7280",textTransform:"uppercase",letterSpacing:2,marginBottom:10}}>Distance</div>
            <div style={{display:"flex",flexWrap:"wrap",gap:5}}>
              {DISTANCES.map(d=>(
                <button key={d.label} className={`pill ${distKey===d.label?"on":""}`} onClick={()=>setDistKey(d.label)}>{d.label}</button>
              ))}
            </div>
            {distKey==="Custom" && <input className="inp" style={{marginTop:8}} placeholder="Miles" value={customMi} onChange={e=>setCustomMi(e.target.value)} type="number" step=".1"/>}
          </div>
          <div className="card">
            <div style={{fontSize:10,color:"#6b7280",textTransform:"uppercase",letterSpacing:2,marginBottom:10}}>Goal Time</div>
            <input className="inp" placeholder="H:MM:SS" value={goalTime} onChange={e=>setGoalTime(e.target.value)}/>
            {goalSec && miles>0 && (
              <div style={{marginTop:10,display:"flex",gap:14}}>
                <div>
                  <div style={{fontSize:8,color:"#6b7280",textTransform:"uppercase",letterSpacing:1}}>Base Pace</div>
                  <div style={{fontSize:22,fontFamily:"'Bebas Neue',sans-serif",letterSpacing:2,color:"#60a5fa",lineHeight:1.1}}>{fmt.pace(basePace)}<span style={{fontSize:10,color:"#4b5563"}}>/mi</span></div>
                </div>
                <div>
                  <div style={{fontSize:8,color:"#6b7280",textTransform:"uppercase",letterSpacing:1}}>Distance</div>
                  <div style={{fontSize:22,fontFamily:"'Bebas Neue',sans-serif",letterSpacing:2,lineHeight:1.1}}>{miles.toFixed(1)}<span style={{fontSize:10,color:"#4b5563"}}>mi</span></div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Pacing Strategy */}
        <div className="card" style={{marginBottom:14}}>
          <div style={{fontSize:10,color:"#6b7280",textTransform:"uppercase",letterSpacing:2,marginBottom:12}}>Pacing Strategy</div>
          <div style={{display:"grid",gridTemplateColumns:"repeat(2,1fr)",gap:8}}>
            {Object.entries(STRATEGIES).map(([k,s])=>(
              <button key={k} className={`sbtn ${strategy===k?"on":""}`}
                onClick={()=>setStrategy(k)}
                style={{borderColor:strategy===k?`${s.color}44`:undefined,background:strategy===k?`${s.color}10`:undefined}}>
                <div style={{display:"flex",alignItems:"center",gap:7,marginBottom:3}}>
                  <div style={{width:7,height:7,borderRadius:"50%",background:strategy===k?s.color:"#2d2d3d"}}/>
                  <span style={{fontSize:12,color:strategy===k?s.color:"#9ca3af"}}>{s.label}</span>
                </div>
                <div style={{fontSize:10,color:"#4b5563",paddingLeft:14}}>{s.desc}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Fuel Strategy selector */}
        {miles >= 6 && (
          <div className="card" style={{marginBottom:14}}>
            <div style={{fontSize:10,color:"#6b7280",textTransform:"uppercase",letterSpacing:2,marginBottom:12}}>Fueling Strategy</div>
            <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:8}}>
              {Object.entries(FUEL_STRATEGIES).map(([k,s])=>(
                <button key={k} className={`sbtn ${fuelStrat===k?"on":""}`}
                  onClick={()=>setFuelStrat(k)}
                  style={{borderColor:fuelStrat===k?`${s.color}44`:undefined,background:fuelStrat===k?`${s.color}10`:undefined}}>
                  <div style={{display:"flex",alignItems:"center",gap:7,marginBottom:3}}>
                    <div style={{width:7,height:7,borderRadius:"50%",background:fuelStrat===k?s.color:"#2d2d3d"}}/>
                    <span style={{fontSize:11,color:fuelStrat===k?s.color:"#9ca3af"}}>{s.label}</span>
                  </div>
                  <div style={{fontSize:10,color:"#4b5563",paddingLeft:14}}>{s.desc}</div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Results tabs */}
        {(splits.length > 0 || true) && (
          <div className="card" style={{minHeight:420}}>
            <div style={{display:"flex",gap:4,marginBottom:16,flexWrap:"wrap"}}>
              {TABS.map(t=>(
                <button key={t} className={`tab ${activeTab===t?"on":""}`} onClick={()=>setActiveTab(t)}>
                  {t==="coach"?"🎽 Coach":t}
                </button>
              ))}
            </div>

            {/* Splits */}
            {activeTab==="splits" && splits.length>0 && (
              <div>
                <div style={{display:"flex",gap:6,marginBottom:10}}>
                  <button className={`pill ${splitView==="mile"?"on":""}`} onClick={()=>setSplitView("mile")}>Mile by Mile</button>
                  <button className={`pill ${splitView==="seg"?"on":""}`} onClick={()=>setSplitView("seg")}>Segments</button>
                </div>
                <div style={{display:"grid",gridTemplateColumns:"44px 1fr 76px 76px",gap:6,padding:"3px 8px",marginBottom:4}}>
                  {["Mile","","Pace","Elapsed"].map((h,i)=>(
                    <div key={i} style={{fontSize:8,color:"#374151",textTransform:"uppercase",letterSpacing:1}}>{h}</div>
                  ))}
                </div>
                <div style={{maxHeight:360,overflowY:"auto"}}>
                  {splitView==="mile" ? splits.map((s,i)=>{
                    const fs   = FUEL_STRATEGIES[fuelStrat];
                    const isFuel = miles>=6 && Math.round(s.elapsed/(fs.interval*60)) !== Math.round((s.elapsed-s.pace)/(fs.interval*60));
                    const pct  = maxPace===minPace?50:100-((s.pace-minPace)/(maxPace-minPace))*60-20;
                    return (
                      <div key={i} className="srow" style={{opacity:s.mile>miles+.5?.4:1}}>
                        <div style={{fontSize:10,color:"#4b5563"}}>{s.mile>miles?`${miles.toFixed(1)}`:s.mile}</div>
                        <div style={{display:"flex",alignItems:"center",gap:6}}>
                          <div className="pbar" style={{width:`${pct}%`,opacity:.65}}/>
                          {isFuel&&<div style={{fontSize:8,color:fs.color,border:`1px solid ${fs.color}44`,borderRadius:3,padding:"1px 4px",whiteSpace:"nowrap"}}>GEL</div>}
                        </div>
                        <div style={{fontSize:12,color:s.stratMult<1?"#34d399":s.stratMult>1?"#f87171":"#e5e7eb",fontVariantNumeric:"tabular-nums"}}>{fmt.pace(s.pace)}</div>
                        <div style={{fontSize:11,color:"#4b5563",fontVariantNumeric:"tabular-nums"}}>{fmt.time(s.elapsed)}</div>
                      </div>
                    );
                  }) : segments.map((seg,i)=>(
                    <div key={i} className="srow">
                      <div style={{fontSize:10,color:"#4b5563"}}>{seg.label}</div>
                      <div/>
                      <div style={{fontSize:12,fontVariantNumeric:"tabular-nums"}}>{fmt.pace(seg.avgPace)}<span style={{fontSize:9,color:"#4b5563"}}> avg</span></div>
                      <div style={{fontSize:11,color:"#4b5563",fontVariantNumeric:"tabular-nums"}}>{fmt.time(seg.elapsed)}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Elevation */}
            {activeTab==="elevation" && (
              <div>
                <ElevChart profile={elevation} miles={miles}/>
                <div style={{display:"flex",gap:8,flexWrap:"wrap",marginTop:12}}>
                  {[
                    ["Est. Gain",    `${elevGain}ft`],
                    ["Est. Loss",    `${raceInfo?.elevation_loss||Math.round(elevGain*.9)}ft`],
                    ["Difficulty",   raceInfo?.difficulty||(elevGain>3000?"hilly":elevGain>1000?"rolling":"flat")],
                    ["Total Miles",  `${miles.toFixed(2)} mi`],
                  ].map(([l,v])=>(
                    <div key={l} style={{background:"rgba(255,255,255,0.03)",border:"1px solid rgba(255,255,255,0.06)",borderRadius:6,padding:"7px 12px",minWidth:90}}>
                      <div style={{fontSize:8,color:"#4b5563",textTransform:"uppercase",letterSpacing:1}}>{l}</div>
                      <div style={{fontSize:15,marginTop:3}}>{v}</div>
                    </div>
                  ))}
                </div>
                {raceInfo?.notable_sections && (
                  <div style={{marginTop:12,background:"rgba(251,191,36,0.07)",border:"1px solid rgba(251,191,36,0.2)",borderRadius:7,padding:"9px 12px",fontSize:11,color:"#fbbf24"}}>
                    ⚠ Key section: {raceInfo.notable_sections}
                  </div>
                )}
              </div>
            )}

            {/* Fueling */}
            {activeTab==="fueling" && (
              <FuelPlan goalSec={goalSec} fuelStrat={fuelStrat} miles={miles} profile={elevation}/>
            )}

            {/* Coach */}
            {activeTab==="coach" && (
              <div style={{height:440,display:"flex",flexDirection:"column"}}>
                <CoachChat raceCtx={raceCtx} profile={runnerProfile} apiKey={apiKey}/>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── API Key Gate ─────────────────────────────────────────────────────────────

function ApiKeyGate({ onKey }) {
  const [val, setVal] = useState("");
  const [err, setErr] = useState("");
  const [testing, setTesting] = useState(false);

  const submit = async () => {
    if (!val.trim().startsWith("sk-ant-")) {
      setErr("That doesn't look like an Anthropic key — should start with sk-ant-");
      return;
    }
    setTesting(true);
    setErr("");
    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": val.trim(),
          "anthropic-version": "2023-06-01",
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body: JSON.stringify({
          model: "claude-sonnet-4-20250514",
          max_tokens: 10,
          messages: [{ role: "user", content: "hi" }],
        }),
      });
      if (res.ok) {
        onKey(val.trim());
      } else {
        const d = await res.json();
        setErr(d?.error?.message || "Invalid key — double check and try again.");
      }
    } catch {
      setErr("Connection error. Check your key and try again.");
    }
    setTesting(false);
  };

  return (
    <div style={{
      minHeight:"100vh", background:"#080810", display:"flex",
      alignItems:"center", justifyContent:"center", padding:24,
      fontFamily:"'DM Mono','Fira Code','Courier New',monospace",
    }}>
      <style>{`@import url('https://fonts.googleapis.com/css2?family=DM+Mono:wght@300;400;500&family=Bebas+Neue&display=swap');`}</style>
      <div style={{maxWidth:420, width:"100%"}}>
        <div style={{fontFamily:"'Bebas Neue',sans-serif",fontSize:44,letterSpacing:5,color:"#fff",marginBottom:4}}>PACE LAB</div>
        <div style={{fontSize:10,color:"#374151",letterSpacing:4,textTransform:"uppercase",marginBottom:32}}>Race Strategy & AI Coach</div>

        <div style={{background:"rgba(255,255,255,0.025)",border:"1px solid rgba(255,255,255,0.07)",borderRadius:12,padding:24}}>
          <div style={{fontSize:13,color:"#9ca3af",marginBottom:6,lineHeight:1.6}}>
            Pace Lab uses the Anthropic API for race search, weather, and your AI coach.
            Enter your API key to get started — it stays in your browser only.
          </div>
          <div style={{fontSize:11,color:"#4b5563",marginBottom:20}}>
            Don't have one? Get a free key at{" "}
            <a href="https://console.anthropic.com" target="_blank" rel="noreferrer"
              style={{color:"#60a5fa",textDecoration:"none"}}>console.anthropic.com</a>
          </div>
          <input
            value={val}
            onChange={e => { setVal(e.target.value); setErr(""); }}
            onKeyDown={e => e.key === "Enter" && submit()}
            placeholder="sk-ant-api03-..."
            type="password"
            style={{
              width:"100%", background:"rgba(255,255,255,0.05)",
              border:`1px solid ${err?"rgba(248,113,113,0.5)":"rgba(255,255,255,0.1)"}`,
              borderRadius:7, padding:"10px 13px", color:"#e5e7eb",
              fontSize:13, outline:"none", fontFamily:"inherit", marginBottom:8,
            }}
          />
          {err && <div style={{fontSize:11,color:"#f87171",marginBottom:8}}>{err}</div>}
          <button
            onClick={submit}
            disabled={testing || !val.trim()}
            style={{
              width:"100%", background:"#60a5fa", color:"#000", border:"none",
              borderRadius:7, padding:"10px", fontSize:13, cursor:"pointer",
              fontFamily:"inherit", opacity: testing||!val.trim() ? 0.5 : 1,
            }}
          >
            {testing ? "Checking..." : "Launch Pace Lab →"}
          </button>
        </div>
        <div style={{fontSize:10,color:"#374151",marginTop:12,textAlign:"center"}}>
          Your key is never stored or sent anywhere except directly to Anthropic.
        </div>
      </div>
    </div>
  );
}

// ─── Root ─────────────────────────────────────────────────────────────────────

const _OriginalPaceLab = PaceLab;

export { ApiKeyGate };
