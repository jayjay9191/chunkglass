const $ = s => document.querySelector(s);
const t = (cn,en) => document.documentElement.lang === 'zh-CN' ? cn : en;
const split = $('#split');
const params = new URLSearchParams(location.search);
const saved = params.get('read');
let mode = 'bytewise';
if (saved === 'whole') mode = 'whole';
if (/^[1-9]\d{0,2}$/.test(saved) && +saved <= 173) {
  mode = 'cut';
  split.value = saved;
}

function paint(prefix, reading, expected) {
  const count = reading.pieces.length;
  $('#' + prefix + 'Total').textContent = reading.usage;
  $('#' + prefix + 'Pieces').replaceChildren(...reading.pieces.map(text => {
    const cell = document.createElement('span');
    cell.textContent = text;
    return cell;
  }));
  const extra = count - expected;
  const stats = $('#' + prefix + 'Stats');
  stats.closest('.run').dataset.diff = String(extra > 0);
  stats.textContent = t(count + ' 个文本片段',count + ' text pieces') + ' · ' +
    (extra ? t('重复 ' + extra + ' 次',extra + ' extra') : t('符合预期','as expected'));
}

function mount(data) {
  const {before,after,bytes} = data;
  if (bytes !== 174 || [before,after].some(d => d.cuts.length !== bytes-1)) throw Error();
  const buttons = document.querySelectorAll('[data-mode]');
  const locale = $('#locale');
  function draw() {
    const n = Number(split.value);
    $('#offset').textContent = n;
    for (const b of buttons) b.setAttribute('aria-pressed', b.dataset.mode === mode);
    for (const b of document.querySelectorAll('[data-jump]')) b.setAttribute('aria-pressed', +b.dataset.jump === n);
    $('#inspector').hidden = mode !== 'cut';
    const read = d => mode === 'cut' ? d.cuts[n-1] : d[mode];
    paint('old',read(before),after.whole.pieces.length);
    paint('new',read(after),after.whole.pieces.length);
    const explanation = mode === 'bytewise'
      ? t('每次只读一个字节。旧版把每条消息处理了三次，修复后各处理一次。',
          'One byte per read. The old client emitted each message three times. The fixed client emits each once.')
      : mode === 'whole'
      ? t('拿到完整响应时，两个版本都算对了。试试在第 78 字节后切开。',
          'Both clients agree on the whole response. Try a single split after byte 78.')
      : before.failures.includes(n)
      ? t('第一块有完整的 JSON，却没有最后的空行。旧版提前处理了一次，下一块到达时又处理了一次。',
          'The first chunk ends with complete JSON but no blank line. The old client counts it here and again on the next read.')
      : t('这个切点没有触发错误。用方向键逐字节移动，或跳到上方的四个失败点。','Both clients agree here. Use the arrow keys to move one byte or jump to a failing split.');
    $('#explain').textContent = explanation;
    const query = mode === 'bytewise' ? '' : '?read=' + (mode === 'cut' ? n : mode);
    locale.search = query;
    // Keep the example shareable without adding a history entry per byte.
    if (location.search !== query) {
      try { history.replaceState(null,'',location.pathname + query + location.hash); } catch {}
    }
  }
  for (const row of before.cuts) {
    const bar = document.createElement('i');
    bar.classList.toggle('hit',before.failures.includes(row.cut));
    $('#marks').append(bar);
  }
  for (const n of before.failures) {
    const b = document.createElement('button');
    b.textContent = n;
    b.dataset.jump = n;
    b.setAttribute('aria-label',t('在第 ' + n + ' 字节后切开','Split after byte ' + n));
    b.onclick = () => { split.value = n; draw(); };
    $('#jumps').append(b);
  }
  for (const b of buttons) b.onclick = () => { mode = b.dataset.mode; draw(); };
  split.oninput = draw;
  draw();
  $('#state').hidden = true;
  $('.modes').hidden = false;
  $('#results').hidden = false;
}

fetch('results.json').then(r => {
  if (!r.ok) throw Error();
  return r.json();
}).then(mount).catch(() => {
  $('#inspector').hidden = true;
  $('#state').textContent = t('暂时无法加载数据，请刷新或打开下方原始数据。','Could not load the measurements. Refresh or open the raw data below.');
});
