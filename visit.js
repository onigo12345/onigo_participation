// 来場の記録（来た時のQR・帰る時のQRで共通）
// 端末の見分けには、このスマホの中で作ったランダムな文字列だけを使う（名前や連絡先は使わない）
(function () {
  const CFG = window.APP_CONFIG || {};
  const sb = (CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && window.supabase)
    ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY) : null;
  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };
  const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());   // 2026-11-05

  function deviceKey() {
    let k = ls.get("onigokko_device");
    if (!k) { const b = new Uint8Array(16); crypto.getRandomValues(b); k = [...b].map((x) => x.toString(16).padStart(2, "0")).join(""); ls.set("onigokko_device", k); }
    return k;
  }
  // QRに入っている設置者の合言葉（?k=…）。読み直しても同じ日なら覚えておく
  function spot() {
    const k = new URLSearchParams(location.search).get("k");
    if (k && /^[a-z0-9]{4,32}$/.test(k)) { ls.set("onigokko_spot", today() + ":" + k); return k; }
    const s = ls.get("onigokko_spot");
    return s && s.startsWith(today() + ":") ? s.split(":")[1] : null;
  }
  async function rpc(name, args) {
    const { data, error } = await sb.rpc(name, args);
    if (error) throw error;
    return data;
  }
  // お試しモード（Supabase未設定）では、このスマホの中だけで同じ動きをまねる
  const local = {
    get() { try { return JSON.parse(ls.get("onigokko_local") || "{}"); } catch { return {}; } },
    put(v) { ls.set("onigokko_local", JSON.stringify(v)); },
  };

  // 端末の記録を、ブラウザにできるだけ消されないよう頼む（対応している端末だけ）
  try { navigator.storage?.persist?.(); } catch {}

  window.Visit = {
    online: !!sb,
    // 開催中か・今遊んでいる人数・開始時刻・よく開かれる曜日と時間帯（誰でも読める。一人ひとりの記録は含まない）
    async status() {
      if (sb) return rpc("public_status", {});
      return { open: true, playing: 3, started_at: new Date(Date.now() - 40 * 60000).toISOString(), last_at: new Date().toISOString(),
               often: [{ dow: 2, slot: "夕方", n: 4 }, { dow: 4, slot: "夕方", n: 3 }], now: new Date().toISOString() };
    },
    // 来た時（「18歳以上・注意書きに同意して参加」を押した時だけ）：参加番号・何回目か・アンケート済みかを返す
    async join() {
      if (sb) return rpc("join_visit", { p_device: deviceKey(), p_spot: spot() });
      const v = local.get(); v.days = v.days || {};
      if (!v.no) v.no = (+ls.get("onigokko_demo_counter") || 0) + 1, ls.set("onigokko_demo_counter", v.no);
      if (!v.days[today()]) v.days[today()] = { arrived: Date.now() };
      else v.days[today()].arrived = v.days[today()].arrived || Date.now();
      local.put(v);
      return { no: v.no, has_profile: !!v.profile, visits: Object.keys(v.days).length };
    },
    // アンケート：同じ学部・同じニックネームの人がいたら {status:"exists"} を返す
    async saveProfile(p) {
      if (sb) {
        const args = { p_device: deviceKey(), p_faculty: p.faculty, p_grade: p.grade || "", p_nickname: p.nickname, p_heard: p.heard || "" };
        try { return await rpc("save_profile", { ...args, p_gender: p.gender || "", p_affil: p.affil || "" }); }
        catch (e) {   // データベースがまだ性別に対応していない時は、性別なしで送る
          if (/save_profile|function|schema cache/i.test(e.message || "")) return rpc("save_profile", args);
          throw e;
        }
      }
      const v = local.get(); v.profile = p; local.put(v); return { status: "ok", no: v.no };
    },
    // 「前にも来た」本人：この端末を前の記録につなぎ直す
    async relink(p) {
      if (sb) return rpc("relink", { p_device: deviceKey(), p_faculty: p.faculty, p_nickname: p.nickname });
      return { status: "notfound" };
    },
    // Instagramで使ってよいかを記録する（今日いちばん新しい画像。ストーリーは1日1回まで）
    async consent(story, feed) {
      if (sb) return rpc("give_consent", { p_device: deviceKey(), p_story: !!story, p_feed: !!feed });
    },
    async addSubmission(image, story, look) {
      if (sb) return rpc("add_submission", { p_device: deviceKey(), p_image: image, p_story: story, p_look: look });
    },
    // 自分の記録をすべて消す（この端末の目印も消す）
    async forget() {
      if (sb && ls.get("onigokko_device")) { const r = await rpc("forget_me", { p_device: deviceKey() }); if (r.status !== "ok" && r.status !== "none") throw new Error(r.status); }
      for (const k of ["onigokko_device", "onigokko_spot", "onigokko_local", "onigokko_no", "onigokko_demo_counter", "onigokko_joined"]) { try { localStorage.removeItem(k); } catch {} }
    },
    async mark(what) {
      try {
        if (sb) return await rpc("mark_visit", { p_device: deviceKey(), p_what: what });
        const v = local.get(); if (v.days?.[today()]) { v.days[today()][what] = true; local.put(v); }
      } catch (e) { console.warn("mark", e); }
    },
    // 帰る時のアンケート：今日なにをして遊んだか
    async play(kinds, note) {
      if (sb) return rpc("record_play", { p_device: deviceKey(), p_kinds: kinds, p_note: note || "" });
      const v = local.get(); const d = v.days?.[today()]; if (d) { d.play = { kinds, note }; local.put(v); } return "ok";
    },
    // 帰る時に、来た時の記録が見つからない人が「18歳以上・同意して手を撮る」を押した時：参加者として登録し、今日の来場を（来た時刻なしで）作る
    async joinLate() {
      if (sb) return rpc("join_at_leave", { p_device: deviceKey(), p_spot: spot() });
      const v = local.get(); v.days = v.days || {};
      if (!v.no) v.no = (+ls.get("onigokko_demo_counter") || 0) + 1, ls.set("onigokko_demo_counter", v.no);
      if (!v.days[today()]) v.days[today()] = { left: Date.now() };
      local.put(v);
      return { no: v.no };
    },
    // 参加後のページ（手の撮影・アンケート）：帰る時刻を記録せずに、今日の情報と通算の回数を返す。feeling を渡すと楽しさだけ記録
    async me(feeling) {
      if (sb) {
        if (!ls.get("onigokko_device")) return { known: false };
        return rpc("me_visit", { p_device: deviceKey(), p_feeling: feeling || null });
      }
      const v = local.get(); if (!v.no) return { known: false };
      v.days = v.days || {}; const d = v.days[today()];
      if (d && feeling) { d.feeling = feeling; local.put(v); }
      return { known: true, no: v.no, visits: Object.keys(v.days).length, nickname: v.profile?.nickname || null,
               has_profile: !!v.profile, adult: true, today: !!d, minutes: null };
    },
    // 帰る時：滞在時間（分）と通算の回数を返す。来た時のQRを読んでいない端末は known:false
    async leave(feeling) {
      if (sb) {
        if (!ls.get("onigokko_device")) return { known: false };
        return rpc("leave_visit", { p_device: deviceKey(), p_spot: spot(), p_feeling: feeling || null });
      }
      const v = local.get(); if (!v.no) return { known: false };
      v.days = v.days || {}; const d = v.days[today()] || {};   // 来た時のQRを読んでいない日は、来場を作らない
      if (v.days[today()]) { if (!(feeling && d.left)) d.left = Date.now(); if (feeling) d.feeling = feeling; local.put(v); }
      return { known: true, no: v.no, visits: Object.keys(v.days).length, nickname: v.profile?.nickname || null,
               has_profile: !!v.profile, adult: true, today: !!v.days[today()],
               minutes: d.arrived ? Math.round((d.left - d.arrived) / 60000) : null };
    },
  };
})();
