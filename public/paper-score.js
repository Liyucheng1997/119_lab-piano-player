// 谱架上的谱:用一个隐藏的 OSMD 按印刷页宽排版,把每一行和每个光标步的时间交给 3D 谱纸。

export function createPaperScore(hall) {
  let osmd = null, host = null;
  let steps = []; // { sys, x, time },时间严格递增
  let index = -1;
  let token = 0;

  function ensure() {
    if (osmd) return osmd;
    host = document.createElement("div");
    host.style.cssText = "position:absolute;left:-20000px;top:0;width:680px;visibility:hidden;pointer-events:none;";
    document.body.appendChild(host);
    osmd = new opensheetmusicdisplay.OpenSheetMusicDisplay(host, {
      autoResize: false, backend: "svg", drawingParameters: "compacttight", followCursor: false,
      drawTitle: false, drawSubtitle: false, drawComposer: false, drawLyricist: false, drawCredits: false, drawPartNames: false,
    });
    // 每一行会被单独裁下来贴到纸上,行与行之间留足空隙,免得上下行的加线音符互相混进来
    osmd.EngravingRules.MinimumDistanceBetweenSystems = 24;
    return osmd;
  }

  return {
    /** 排版并摆上谱架。排不出来时返回 false(仍可只听演奏) */
    async set(xml, parsed, meta) {
      const mine = ++token;
      steps = [];
      index = -1;
      const seconds = (whole) => {
        const q = whole * 4, map = parsed.tempoMap;
        let i = map.length - 1;
        while (i > 0 && map[i].q > q) i--;
        return map[i].sec + ((q - map[i].q) * 60) / map[i].bpm;
      };
      try {
        const o = ensure();
        await new Promise((r) => setTimeout(r, 30)); // 先让界面画出「正在摆谱」
        await o.load(xml);
        if (mine !== token) return false;
        o.zoom = 1;
        o.render();
        const cursor = o.cursor;
        cursor.reset();
        cursor.show();
        const systems = [], found = [];
        for (let guard = 0; !cursor.iterator.EndReached && guard < 100000; guard++) {
          const img = cursor.cursorElement;
          const y = parseFloat(img.style.top) || 0, x = parseFloat(img.style.left) || 0;
          const h = parseFloat(img.style.height) || img.getBoundingClientRect().height || 100;
          let si = systems.findIndex((s) => Math.abs(s.top - y) <= 2);
          if (si < 0) si = systems.push({ top: y, bottom: y + h }) - 1;
          systems[si].bottom = Math.max(systems[si].bottom, y + h);
          // 反复记号会让光标跳回去,而演奏不反复:只保留时间向前走的步
          const time = seconds(cursor.iterator.currentTimeStamp.RealValue);
          if (!found.length || time > found[found.length - 1].time + 1e-6) found.push({ sys: si, x, time });
          cursor.next();
        }
        const img = cursor.cursorElement;
        cursor.reset();
        cursor.hide();
        // 每行的真实上下边界(含加线音符、连线、力度记号)
        const drawn = (o.GraphicSheet.MusicPages || []).flatMap((p) => p.MusicSystems || []);
        if (drawn.length === systems.length) {
          drawn.forEach((sys, i) => {
            const box = sys.PositionAndShape;
            systems[i].inkTop = (box.AbsolutePosition.y + box.BorderMarginTop) * 10;
            systems[i].inkBottom = (box.AbsolutePosition.y + box.BorderMarginBottom) * 10;
          });
        }
        const svg = host.querySelector("svg");
        if (!svg || !systems.length) throw new Error("排版为空");
        const parent = (img && img.offsetParent) || host;
        const pr = parent.getBoundingClientRect(), sr = svg.getBoundingClientRect();
        await hall.setScore({ svgEl: svg, systems, offsetX: sr.left - pr.left - parent.clientLeft + parent.scrollLeft, offsetY: sr.top - pr.top - parent.clientTop + parent.scrollTop, ...meta });
        if (mine !== token) return false;
        steps = found;
        this.sync(0);
        return true;
      } catch (e) {
        console.warn("谱面排版失败:", e);
        if (mine === token) hall.setScore({ ...meta, coverLines: ["这份谱暂时排不出来", "琴声仍然完整"] });
        return false;
      }
    },
    /** 没有谱面的曲子:纸上写曲名和几句话 */
    cover(meta) {
      token++;
      steps = [];
      index = -1;
      hall.setScore(meta);
    },
    blank() {
      token++;
      steps = [];
      index = -1;
      hall.setBlank();
    },
    sync(t) {
      if (!steps.length) return;
      let i = index >= 0 && steps[index].time <= t + 1e-3 ? index : 0;
      while (i + 1 < steps.length && steps[i + 1].time <= t + 1e-3) i++;
      if (i === index) return;
      index = i;
      hall.setCursor(steps[i].sys, steps[i].x);
    },
    /** 谱面上某一点对应的演奏时刻(秒);没有则 null */
    timeAt({ system, x }) {
      let best = null, gap = Infinity;
      steps.forEach((s) => {
        if (s.sys !== system) return;
        const d = Math.abs(s.x - x);
        if (d < gap) [best, gap] = [s, d];
      });
      return best ? best.time : null;
    },
  };
}
