// 从 wrangler 输出中提取 JSON 结果。输出可能带日志、警告和 ANSI 颜色。
// 用法：
//   node wrangler-results.mjs          → 输出第一行第一列（优先列 c）
//   node wrangler-results.mjs name     → 输出所有行的 name 列，每行一个
let s = "";
process.stdin.on("data", (d) => (s += d)).on("end", () => {
  s = s.replace(/\x1b\[[0-9;]*m/g, "").replace(/\r/g, "\n");

  const rowsOf = (txt) => {
    try {
      const j = JSON.parse(txt);
      const arr = Array.isArray(j) ? j : [j];
      for (const o of arr) {
        if (o && Array.isArray(o.results)) return o.results;
      }
    } catch {}
    return null;
  };

  const findRows = () => {
    // 从每个 [ 或 { 开始，截取到最后一个 } 或 ] 尝试解析
    for (let i = 0; i < s.length; i++) {
      if (s[i] !== "[" && s[i] !== "{") continue;
      for (const end of [s.lastIndexOf("]"), s.lastIndexOf("}")]) {
        if (end <= i) continue;
        const rows = rowsOf(s.slice(i, end + 1));
        if (rows) return rows;
      }
    }
    return null;
  };

  const rows = findRows();
  if (!rows) {
    console.error("无法解析 wrangler 输出:\n" + s);
    process.exit(1);
  }

  const col = process.argv[2];
  const val = (row) => {
    if (!row) return "";
    if (col && row[col] !== undefined && row[col] !== null) return String(row[col]);
    if (row.c !== undefined && row.c !== null) return String(row.c);
    const k = Object.keys(row)[0];
    return k === undefined ? "" : String(row[k]);
  };

  if (col) {
    console.log(rows.map(val).join("\n"));
  } else {
    console.log(val(rows[0]));
  }
});
