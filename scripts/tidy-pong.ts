/**
 * Rearrange the saved Pong cartridge.
 * Changes positions, display labels, pin display names, and Note frames only.
 * Wires, ids, kinds, pin ids, bindings, and saved state stay put.
 *
 * Run from the project directory:
 *   node --experimental-strip-types scripts/tidy-pong.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { geometry } from '../src/model/geom.ts';
import { runFrame } from '../src/sim/engine.ts';
import type { ScreenMap } from '../src/sim/screen.ts';
import type { SoundMap, Voice } from '../src/sim/sound.ts';
import { parseWorkspace } from '../src/state/persist.ts';
import type { Circuit, Comp, CustomIc, Doc, Memory } from '../src/types.ts';

const GRID = 20;
const PAD_L = 40;
const PAD_R = 40;
const PAD_T = 100;
const PAD_B = 40;
const GAP_X = 40;
const GAP_Y = 40;
const BAND_GAP = 80;
const ROW_GAP = 80;

type Bands = string[][][];

interface Section {
  id: string;
  title: string;
  description?: string;
  color: string;
  bands: Bands;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function snapUp(n: number): number {
  return Math.ceil(n / GRID) * GRID;
}

function must(circuit: Circuit, id: string, where: string): Comp {
  const comp = circuit.components.find((item) => item.id === id);
  if (!comp) throw new Error(`${where} is missing part ${id}`);
  return comp;
}

function renamePins(chip: CustomIc, names: Record<string, string>) {
  for (const [id, name] of Object.entries(names)) {
    const pin = chip.pins.find((item) => item.id === id);
    if (!pin) throw new Error(`${chip.name} is missing pin ${id}`);
    pin.name = name;
  }
}

function labelAll(circuit: Circuit, where: string, labels: Record<string, string>) {
  for (const [id, label] of Object.entries(labels)) {
    must(circuit, id, where).label = label;
  }
}

function placeSection(circuit: Circuit, library: readonly CustomIc[], section: Section, ox: number, oy: number): Box {
  const noteX = snapUp(ox);
  const noteY = snapUp(oy);
  let cursorY = noteY + PAD_T;
  let maxR = noteX + PAD_L;
  let maxB = noteY + PAD_T;
  const seen = new Set<string>();
  for (let bandIndex = 0; bandIndex < section.bands.length; bandIndex += 1) {
    const band = section.bands[bandIndex] ?? [];
    let cursorX = noteX + PAD_L;
    let bandBottom = cursorY;
    for (const column of band) {
      let y = cursorY;
      let colW = 0;
      for (const id of column) {
        if (seen.has(id)) throw new Error(`${section.title} places ${id} twice`);
        seen.add(id);
        const comp = must(circuit, id, section.title);
        if (comp.kind === 'note') throw new Error(`${section.title} tried to place note ${id}`);
        const body = geometry(comp, library);
        comp.x = cursorX;
        comp.y = y;
        colW = Math.max(colW, body.w);
        maxR = Math.max(maxR, comp.x + body.w);
        maxB = Math.max(maxB, comp.y + body.h);
        bandBottom = Math.max(bandBottom, comp.y + body.h);
        y = snapUp(y + body.h + GAP_Y);
      }
      cursorX = snapUp(cursorX + colW + GAP_X);
    }
    if (bandIndex < section.bands.length - 1) cursorY = snapUp(bandBottom + BAND_GAP);
  }
  const titleW = 48 + section.title.length * 8.2;
  const w = Math.max(220, snapUp(Math.max(maxR - noteX + PAD_R, titleW)));
  const h = Math.max(140, snapUp(maxB - noteY + PAD_B));
  const note: Comp = {
    id: section.id,
    kind: 'note',
    x: noteX,
    y: noteY,
    w,
    h,
    label: section.title,
    color: section.color,
  };
  if (section.description) note.description = section.description;
  circuit.components.unshift(note);
  return { x: noteX, y: noteY, w, h };
}

function placeRow(circuit: Circuit, library: readonly CustomIc[], sections: Section[], x: number, y: number): Box {
  let cursor = snapUp(x);
  let height = 0;
  const start = cursor;
  for (const section of sections) {
    const box = placeSection(circuit, library, section, cursor, y);
    height = Math.max(height, box.h);
    cursor = snapUp(box.x + box.w + ROW_GAP);
  }
  return { x: start, y: snapUp(y), w: Math.max(0, cursor - start - ROW_GAP), h: height };
}

function placeRows(circuit: Circuit, library: readonly CustomIc[], rows: Section[][], x = 40, y = 40): void {
  let cursorY = snapUp(y);
  for (const row of rows) {
    const box = placeRow(circuit, library, row, x, cursorY);
    cursorY = snapUp(box.y + box.h + ROW_GAP);
  }
}

function section(id: string, title: string, color: string, bands: Bands, description?: string): Section {
  return { id, title, color, bands, description };
}

function one(id: string, title: string, color: string, columns: string[][], description?: string): Section {
  return section(id, title, color, [columns], description);
}

function requireCovered(circuit: Circuit, where: string, bands: Bands) {
  const want = new Set(circuit.components.filter((comp) => comp.kind !== 'note').map((comp) => comp.id));
  const got = new Set(bands.flat(2));
  for (const id of got) {
    if (!want.has(id)) throw new Error(`${where} names unknown part ${id}`);
  }
  const missing = [...want].filter((id) => !got.has(id));
  if (missing.length > 0) throw new Error(`${where} did not place ${missing.join(', ')}`);
}

export function applyLayout(doc: Doc) {
  const library = doc.library;
  const byId = (id: string) => {
    const chip = library.find((item) => item.id === id);
    if (!chip) throw new Error(`missing chip ${id}`);
    return chip;
  };

  const updown = byId('ic-updown4');
  const player = byId('ic2ji3gsw');
  const axis = byId('ic5a0zug9');
  const paddle = byId('ic30t9b8p');
  const pong = byId('ic83bbh7d');
  const cart = byId('ic1igju02');

  renamePins(player, { A: 'Up', B: 'Down', Q1: 'Y1', Q2: 'Y2', Q4: 'Y4', Q8: 'Y8' });
  renamePins(axis, { Clk2: 'Turn' });
  renamePins(paddle, { inupi1wmeQ: 'Serve', outui0ylz9A: 'Hit' });
  renamePins(pong, {
    inuymaujlQ: 'Serve',
    'Screen G / Screen I': 'Screen G+I',
    outu2dcyb81: 'Player 1',
    outu2dcyb82: 'Player 2',
    outu2dcyb84: 'Player 4',
    outu2dcyb88: 'Player 8',
    outu5i0xyo1: 'AI 1',
    outu5i0xyo2: 'AI 2',
    outu5i0xyo4: 'AI 4',
    outu5i0xyo8: 'AI 8',
  });
  renamePins(cart, {
    inu2uz7cxQ: 'Serve',
    'Screen G / Screen I': 'Screen G+I',
  });

  labelAll(updown.circuit, updown.name, {
    reg: 'Register',
    alu: 'Add or Subtract',
    u3jqll9: 'Next Value',
    one: 'One',
    zero: 'Zero',
  });
  labelAll(player.circuit, player.name, {
    c1x37cy4: 'Position',
    c1zp0b20: 'Low Bits',
    c1y8mbq7: 'High Bits',
    c20dx505: 'At End',
    ueqbl26: 'Both High',
    uhnf66i: 'Not Top',
    c21pfqya: 'Move Up',
    c23udjpf: 'Move Down',
    c24ghbis: 'Load',
  });
  labelAll(axis.circuit, axis.name, {
    c4ho4ped: 'High',
    c4pyoblf: 'Clock',
    c4fsruwn: 'Position',
    c4kxdpii: 'End Low',
    c4ju81m8: 'End High',
    c4nt424p: 'Any Low',
    c4mpr70r: 'Any High',
    c4i7ipr5: 'At End',
    c4l2va6g: 'Anywhere',
    c4o5okel: 'Turn',
    c4g0853z: 'Direction',
  });
  labelAll(paddle.circuit, paddle.name, {
    c1lvooh1: 'High',
    c1oiiuh0: 'Clock',
    uocmjaf: 'Low',
    c1micuax: 'Position',
    c1pml5t3: 'Q1 and Q2',
    c1qiv0to: 'Q4 and Q8',
    c1uhv87f: 'Q1 or Q2',
    c1tf7mi1: 'Q4 or Q8',
    c1yw2hbj: 'Not Q2',
    c1rj8703: 'Far End',
    c1sgqe9m: 'Anywhere',
    c1zdlo87: 'Hit Pattern',
    c206h63a: 'Clear Bits',
    c1v8xp3g: 'Not End',
    c21zsl8b: 'Left Hit',
    uhrrnid: 'Recenter',
    c1xdbr7u: 'Turn Right',
    c1wom6ob: 'Turn Left',
    unzz40x: 'Center Set',
    um53j2k: 'Serve Not',
    c1n6tx97: 'Direction',
    ul2xdcz: 'Center',
    uhprc3w: 'Hit',
  });
  labelAll(pong.circuit, pong.name, {
    c3y8b1pg: 'Player',
    c3zcogxc: 'AI',
    c4nt49ge: 'Low Bits',
    c4og1hwv: 'High Bits',
    c4m5mqpm: 'Off Center',
    c4l8ys6n: 'Above Ball',
    c4pxlwoi: 'Chase',
    c3wzdz1i: 'Ball Y',
    c4rsyzqo: 'Ball X',
    uok9ovx: 'Hit',
    c4qpakio: 'Subtract',
    c4w8gopm: 'Ball vs Player',
    c4kpb9ge: 'Ball vs AI',
    c4xhg06s: 'Not S4',
    c4yztnfc: 'Not S8',
    uad7pk9: 'Not Low Bits',
    c50fzq8l: 'Hit Left',
    c4t31smq: 'Not S4',
    c4sggwix: 'Not S8',
    c4uzvi99: 'Not Low Bits',
    c4vnrxsh: 'Hit Right',
    upvslob: 'High Bits',
    u5tpcwt: 'Low Bits',
    u48npco: 'Right Edge',
    uc7k4ed: 'Reset',
    udapi9t: 'Player Score',
    u2dcyb8: 'Player',
    u7ihlyl: 'Low Bits',
    u8avioa: 'High Bits',
    u6j13s6: 'Any Bit',
    u9102vj: 'Left Edge',
    u4hc81c: 'Reset',
    u3y8slt: 'AI Score',
    u5i0xyo: 'AI',
    c419scw6: 'Scan',
    c42t3065: 'Reset',
    c465r51n: 'Not Clock',
    c40399b6: 'Spare',
    c437sy5y: 'Q1 or Q2',
    c48tnp61: 'Q1 and Q2',
    c49mbxid: 'Is Ball',
    c4aqjssn: 'Not Q4',
    c44vqcm7: 'Any Count',
    u5su4ud: 'Blank',
    c45004up: 'Clear',
    c47ndfxm: 'Write',
    c4be3vd9: 'Blue',
    c4em8flp: 'High',
    c4fcvuwp: 'Low',
    c4d6rh7y: 'X Pattern',
    c4g9arba: 'Paddle',
    c4ia2070: 'Zero',
    c4hg5ros: 'Screen Y Sum',
    c4c0a7pt: 'Screen X',
    c4jqsk1s: 'Screen Y',
    c3xoko9e: 'Green',
  });
  labelAll(cart.circuit, cart.name, {
    cs8yudc: 'Player',
    ct96t3j: 'AI',
    cqbut6z: 'Ball X',
    crpsgsb: 'Ball Y',
    cuu9a81: 'Scan',
    u2uz7cx: 'Serve',
    cvzz4ti: 'Pong',
    cyhg402: 'Enable',
    c104yko5: 'Hit or Win',
    czuysdg: 'Wave',
    cx0of0e: 'Speaker',
  });
  labelAll(doc.circuit, 'board', {
    u6esxtbg: 'Up',
    u6g59zmh: 'Down',
    u481a68: 'Serve',
    u1j2rzye: 'Pong',
    u2y97ba: 'Playfield',
    ukthqpj: 'Player',
    unelnh6: 'AI',
  });

  const updownBands: Bands = [[[['u2q8xvf', 'one', 'zero'], ['alu'], ['u3jqll9'], ['reg']]]];
  const playerBands: Bands = [
    [[['c1x37cy4'], ['c1zp0b20', 'c1y8mbq7', 'ueqbl26'], ['c20dx505', 'uhnf66i'], ['c21pfqya', 'c23udjpf'], ['c24ghbis']]],
  ];
  const axisBands: Bands = [
    [[['c4ho4ped', 'c4pyoblf'], ['c4fsruwn'], ['c4kxdpii', 'c4ju81m8', 'c4nt424p', 'c4mpr70r'], ['c4i7ipr5', 'c4l2va6g'], ['c4o5okel', 'c4g0853z']]],
  ];
  const paddleBands: Bands = [
    [[
      ['upi1wme', 'c1lvooh1', 'c1oiiuh0', 'uocmjaf'],
      ['c1micuax'],
      ['c1pml5t3', 'c1qiv0to', 'c1uhv87f', 'c1tf7mi1', 'c1yw2hbj'],
      ['c1rj8703', 'c1sgqe9m', 'c1zdlo87', 'c206h63a'],
      ['c1v8xp3g', 'c21zsl8b', 'uhrrnid'],
      ['c1xdbr7u', 'c1wom6ob', 'unzz40x', 'um53j2k'],
      ['c1n6tx97', 'ul2xdcz', 'uhprc3w'],
      ['ui0ylz9'],
    ]],
  ];
  const pongRows: Section[][] = [
    [
      one('note-player', 'Player Paddle', 'blue', [['c3y8b1pg']], 'Moves with Up and Down.'),
      one(
        'note-hit',
        'Hit Detection',
        'red',
        [['c4w8gopm'], ['c4xhg06s', 'c4yztnfc', 'uad7pk9', 'c50fzq8l'], ['c4qpakio'], ['c4kpb9ge'], ['c4t31smq', 'c4sggwix', 'c4uzvi99', 'c4vnrxsh']],
        'Compares the ball with each paddle.',
      ),
      one(
        'note-ai',
        'AI Paddle',
        'violet',
        [['c4nt49ge', 'c4og1hwv'], ['c4m5mqpm', 'c4l8ys6n'], ['c4pxlwoi'], ['c3zcogxc']],
        'Follows the ball.',
      ),
    ],
    [
      one('note-serve', 'Serve Button', 'amber', [['uymaujl']], 'Releases the ball while it is held.'),
      one('note-bally', 'Ball Y (1-Axis Bounce)', 'teal', [['c3wzdz1i']], 'Bounces between the top and the bottom.'),
      one('note-ballx', 'Ball X (Paddle Bounce)', 'green', [['c4rsyzqo'], ['uok9ovx']], 'Bounces off the paddles.'),
    ],
    [
      section(
        'note-score',
        'Scoring',
        'amber',
        [
          [['upvslob', 'u5tpcwt'], ['u48npco'], ['uc7k4ed', 'udapi9t'], ['u2dcyb8', 'u2lbf1w']],
          [['u7ihlyl', 'u8avioa'], ['u6j13s6'], ['u9102vj'], ['u4hc81c', 'u3y8slt'], ['u5i0xyo', 'u3hohz8']],
        ],
        'The right edge scores for the player. The left edge scores for the AI.',
      ),
    ],
    [
      one(
        'note-gpu',
        'GPU: Screen Drawing Counter',
        'blue',
        [
          ['c419scw6', 'c42t3065', 'c465r51n', 'c40399b6'],
          ['c437sy5y', 'c48tnp61', 'c49mbxid', 'c4aqjssn', 'c44vqcm7'],
          ['u5su4ud', 'c45004up', 'c47ndfxm', 'c4be3vd9'],
          ['c4em8flp', 'c4fcvuwp', 'c4d6rh7y'],
          ['c4g9arba', 'c4ia2070', 'c4hg5ros'],
          ['c4c0a7pt', 'c4jqsk1s', 'c3xoko9e'],
        ],
        'Scans the 16 by 16 screen and draws the paddles and the ball.',
      ),
    ],
  ];

  requireCovered(updown.circuit, updown.name, updownBands.flat());
  requireCovered(player.circuit, player.name, playerBands.flat());
  requireCovered(axis.circuit, axis.name, axisBands.flat());
  requireCovered(paddle.circuit, paddle.name, paddleBands.flat());

  placeRows(
    updown.circuit,
    library,
    [[one('note-counter', 'Counter', 'amber', updownBands[0]?.[0] ?? [], 'Adds or subtracts one, or jumps back to center.')]],
  );
  placeRows(
    player.circuit,
    library,
    [[one('note-paddle-position', 'Paddle Position', 'blue', playerBands[0]?.[0] ?? [], 'Stops at the top and the bottom.')]],
  );
  placeRows(
    axis.circuit,
    library,
    [[one('note-axis', 'Up And Down', 'teal', axisBands[0]?.[0] ?? [], 'Steps one pixel and turns around at each end.')]],
  );
  placeRows(
    paddle.circuit,
    library,
    [[one('note-bounce', 'Bounce Logic', 'green', paddleBands[0]?.[0] ?? [], 'Moves the ball and turns when a paddle hits.')]],
  );
  placeRows(pong.circuit, library, pongRows);

  const clockNote = one(
    'note-clocks',
    'Clocks',
    'teal',
    [['cs8yudc', 'ct96t3j', 'cqbut6z', 'crpsgsb', 'cuu9a81']],
    'Speeds for the paddles, the ball, and the screen scan.',
  );
  const serveNote = one('note-cart-serve', 'Serve Button', 'amber', [['u2uz7cx']], 'Hold to release the ball.');
  const pongNote = one('note-cart-pong', 'Pong', 'blue', [['cvzz4ti']]);
  const soundNote = one(
    'note-sound',
    'Sound Effects',
    'violet',
    [['czuysdg', 'cyhg402', 'c104yko5'], ['cx0of0e']],
    'Beeps on a hit, a win, and a loss.',
  );
  const clocks = placeSection(cart.circuit, library, clockNote, 40, 40);
  const serve = placeSection(cart.circuit, library, serveNote, 40, clocks.y + clocks.h + ROW_GAP);
  const leftW = Math.max(clocks.w, serve.w);
  placeSection(cart.circuit, library, pongNote, 40 + leftW + ROW_GAP, 40);
  const pongBox = cart.circuit.components.find((comp) => comp.id === 'note-cart-pong');
  if (!pongBox) throw new Error('missing Pong note');
  const pongGeom = geometry(pongBox, library);
  placeSection(cart.circuit, library, soundNote, pongBox.x + pongGeom.w + ROW_GAP, 40);
  requireCovered(cart.circuit, cart.name, [
    clockNote.bands,
    serveNote.bands,
    pongNote.bands,
    soundNote.bands,
  ].flat());

  placeRows(doc.circuit, library, [
    [
      one('note-controls', 'Controls', 'blue', [['u6esxtbg', 'u6g59zmh', 'u481a68']], 'Arrow Up and Arrow Down move the player. Space serves.'),
      one('note-cartridge', 'Pong Cartridge', 'green', [['u1j2rzye']]),
      one('note-playfield', 'Playfield', 'teal', [['u2y97ba']], '16 by 16 color screen.'),
      one('note-scores', 'Scores', 'amber', [['ukthqpj'], ['unelnh6']], 'Player, then AI.'),
    ],
  ]);

  assertNoOverlap(doc);
}

function rectsOverlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function assertNoOverlap(doc: Doc) {
  const boards: { name: string; circuit: Circuit }[] = [
    { name: 'board', circuit: doc.circuit },
    ...doc.library.map((chip) => ({ name: chip.name, circuit: chip.circuit })),
  ];
  for (const board of boards) {
    const notes = board.circuit.components.filter((comp) => comp.kind === 'note');
    const parts = board.circuit.components.filter((comp) => comp.kind !== 'note');
    for (let i = 0; i < parts.length; i += 1) {
      for (let j = i + 1; j < parts.length; j += 1) {
        const a = parts[i];
        const b = parts[j];
        if (!a || !b) continue;
        const ag = geometry(a, doc.library);
        const bg = geometry(b, doc.library);
        if (rectsOverlap({ x: a.x, y: a.y, w: ag.w, h: ag.h }, { x: b.x, y: b.y, w: bg.w, h: bg.h })) {
          throw new Error(`${board.name} overlaps ${a.id} and ${b.id}`);
        }
        const aw = Math.max(ag.w, (a.label?.length ?? 0) * 7.2);
        const bw = Math.max(bg.w, (b.label?.length ?? 0) * 7.2);
        const al = { x: a.x + ag.w / 2 - aw / 2, y: a.y - 16, w: aw, h: 16 };
        const bl = { x: b.x + bg.w / 2 - bw / 2, y: b.y - 16, w: bw, h: 16 };
        if (a.label && b.label && rectsOverlap(al, bl)) {
          throw new Error(`${board.name} labels overlap ${a.id} (${a.label}) and ${b.id} (${b.label})`);
        }
        if (a.label && rectsOverlap(al, { x: b.x, y: b.y, w: bg.w, h: bg.h })) {
          throw new Error(`${board.name} label ${a.label} covers ${b.id}`);
        }
      }
    }
    for (const note of notes) {
      const box = geometry(note, doc.library);
      for (const other of notes) {
        if (other.id === note.id) continue;
        const otherBox = geometry(other, doc.library);
        if (rectsOverlap({ x: note.x, y: note.y, w: box.w, h: box.h }, { x: other.x, y: other.y, w: otherBox.w, h: otherBox.h })) {
          throw new Error(`${board.name} notes overlap ${note.label} and ${other.label}`);
        }
      }
    }
    if (notes.length === 0) continue;
    for (const part of parts) {
      const body = geometry(part, doc.library);
      const cx = part.x + body.w / 2;
      const cy = part.y + body.h / 2;
      const hosts = notes.filter((note) => {
        const box = geometry(note, doc.library);
        return cx >= note.x && cx <= note.x + box.w && cy >= note.y && cy <= note.y + box.h;
      });
      if (hosts.length !== 1) {
        throw new Error(`${board.name} part ${part.id} sits in ${hosts.length} notes`);
      }
    }
  }
}

const LAYOUT_KEYS = new Set(['x', 'y', 'label', 'w', 'h', 'description', 'color']);

function stripComp(comp: Comp): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(comp)) {
    if (!LAYOUT_KEYS.has(key)) copy[key] = value;
  }
  return copy;
}

function assertLayoutOnly(before: Doc, after: Doc) {
  if (before.library.length !== after.library.length) throw new Error('library size changed');
  if (JSON.stringify(before.view) !== JSON.stringify(after.view)) throw new Error('view changed');
  for (let i = 0; i < before.library.length; i += 1) {
    const a = before.library[i];
    const b = after.library[i];
    if (!a || !b || a.id !== b.id || a.name !== b.name || a.pack !== b.pack) throw new Error('chip identity changed');
    if (a.pins.length !== b.pins.length) throw new Error(`${a.name} pin count changed`);
    for (let p = 0; p < a.pins.length; p += 1) {
      const ap = a.pins[p];
      const bp = b.pins[p];
      if (!ap || !bp) throw new Error('missing pin');
      if (ap.id !== bp.id || ap.dir !== bp.dir || ap.side !== bp.side || ap.order !== bp.order) {
        throw new Error(`${a.name} pin ${ap.id} identity changed`);
      }
      if (JSON.stringify(ap.binding) !== JSON.stringify(bp.binding)) {
        throw new Error(`${a.name} pin ${ap.id} binding changed`);
      }
    }
    assertCircuit(a.name, a.circuit, b.circuit);
  }
  assertCircuit('board', before.circuit, after.circuit);
}

function assertCircuit(name: string, before: Circuit, after: Circuit) {
  if (JSON.stringify(before.wires) !== JSON.stringify(after.wires)) throw new Error(`${name} wires changed`);
  const afterById = new Map(after.components.map((comp) => [comp.id, comp]));
  for (const comp of before.components) {
    const next = afterById.get(comp.id);
    if (!next) throw new Error(`${name} lost ${comp.id}`);
    if (next.kind === 'note') throw new Error(`${name} turned ${comp.id} into a note`);
    if (JSON.stringify(stripComp(comp)) !== JSON.stringify(stripComp(next))) {
      throw new Error(`${name} changed ${comp.id} beyond layout: ${JSON.stringify(stripComp(comp))} vs ${JSON.stringify(stripComp(next))}`);
    }
  }
  for (const comp of after.components) {
    if (before.components.some((item) => item.id === comp.id)) continue;
    if (comp.kind !== 'note') throw new Error(`${name} added non-note ${comp.id}`);
  }
}

function digestFrame(
  values: Record<string, 0 | 1 | 'X'>,
  memory: Memory,
  screens: ScreenMap,
  voices: Voice[],
  samples: { path: string; value: number }[],
  oscillating: boolean,
): string {
  const vals = Object.keys(values)
    .sort()
    .map((key) => `${key}=${values[key]}`)
    .join(',');
  const mem = Object.keys(memory)
    .sort()
    .map((key) => {
      const entry = memory[key];
      return `${key}:${entry?.q}:${entry?.prevClk}:${entry?.phase}:${entry?.acc}`;
    })
    .join('|');
  const pixels = Object.keys(screens)
    .sort()
    .map((key) => {
      const screen = screens[key];
      if (!screen) return key;
      return `${key}:${screen.frontBuffer.join('')}:${screen.backBuffer.join('')}:${screen.prevWr}:${screen.prevClr}`;
    })
    .join('/');
  const heard = voices.map((voice) => `${voice.path}:${voice.en}:${voice.hz}:${voice.wave}:${voice.volume}`).join(',');
  const audio = samples.map((sample) => `${sample.path}:${sample.value}`).join(',');
  return `${oscillating ? 1 : 0}#${vals}#${mem}#${pixels}#${heard}#${audio}`;
}

function trace(doc: Doc, memory: Memory, screens: ScreenMap): string[] {
  const mem = structuredClone(memory);
  const scr = structuredClone(screens);
  const sounds: SoundMap = new Map();
  const none = new Set<string>();
  const up = new Set(['u6esxtbg']);
  const down = new Set(['u6g59zmh']);
  const serve = new Set(['u481a68']);
  const plan: { n: number; keys: Set<string> }[] = [
    { n: 30, keys: none },
    { n: 45, keys: up },
    { n: 45, keys: down },
    { n: 40, keys: serve },
    { n: 30, keys: none },
  ];
  const lines: string[] = [];
  for (const step of plan) {
    for (let i = 0; i < step.n; i += 1) {
      const result = runFrame(doc.circuit, doc.library, mem, step.keys, 16, 'root', false, scr, sounds);
      lines.push(digestFrame(result.values, mem, scr, result.voices, result.samples, result.oscillating));
    }
  }
  return lines;
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === new URL(`file://${entry}`).href || import.meta.url.endsWith(entry);
}

if (isDirectRun()) {
const backupPath = new URL('../backups/logicsim-workspace-2026-12-19-0946.json', import.meta.url);
const backup = JSON.parse(readFileSync(backupPath, 'utf8')) as {
  kind: string;
  version: number;
  doc: Doc;
  memory: Memory;
  screens?: unknown;
};
const tidied = structuredClone(backup);
applyLayout(tidied.doc);
assertLayoutOnly(backup.doc, tidied.doc);

const before = parseWorkspace(backup);
const after = parseWorkspace(tidied);
if (!before || !after) throw new Error('workspace did not parse');
const started = Date.now();
const left = trace(before.doc, before.memory, before.screens);
const right = trace(after.doc, after.memory, after.screens);
if (left.length !== right.length) throw new Error('trace length changed');
for (let i = 0; i < left.length; i += 1) {
  if (left[i] !== right[i]) {
    console.error('mismatch at frame', i);
    console.error(left[i]?.slice(0, 500));
    console.error(right[i]?.slice(0, 500));
    throw new Error('simulation changed');
  }
}
console.log(`simulation matched across ${left.length} frames in ${Date.now() - started}ms`);

const notes = [
  ...tidied.doc.circuit.components,
  ...tidied.doc.library.flatMap((chip) => chip.circuit.components),
].filter((comp) => comp.kind === 'note');
console.log(
  notes
    .map((note) => `${note.label} ${note.color} ${note.w}x${note.h}`)
    .join('\n'),
);

const published = {
  kind: 'logicsim-workspace' as const,
  version: 1 as const,
  doc: tidied.doc,
  memory: {},
};
const text = `${JSON.stringify(published, null, 2)}\n`;
const examplePath = new URL('../examples/pong-cartridge.json', import.meta.url);
const publicPath = new URL('../public/pong-cartridge.json', import.meta.url);
writeFileSync(examplePath, text);
writeFileSync(publicPath, text);
console.log('wrote cartridge', text.length, 'bytes');
}
