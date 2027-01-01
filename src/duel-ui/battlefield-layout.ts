// The scrollport belongs to a seat. Keep the actual buttons in their original
// lanes so resize doesn't detach a focused card or interrupt a gesture.
const GAP = 7;
const HIT = 44;
const INSET = 5;

function readGroups(seat: HTMLElement) {
  const groups = (lane: string) => Array.from(seat.querySelectorAll<HTMLElement>(lane + ' > *'));
  return [...groups('.sh-lane--perms'), ...groups('.sh-lane--lands')].map(element => {
    const slot = element.querySelector<HTMLElement>('.sh-card-slot') ?? element;
    const auras = element.querySelector<HTMLElement>('.sh-aura-row');
    return {
      element, slot, auras,
      count: auras?.querySelectorAll('.sh-aura-tuck').length ?? 0,
      land: slot.classList.contains('sh-card-slot--land'),
      creature: !!slot.querySelector('.sh-perm--creature'),
      participating: !!slot.querySelector('.is-attacking, .is-blocking'),
      tapped: slot.classList.contains('is-tapped'),
    };
  });
}
type Group = ReturnType<typeof readGroups>[number];

const NAME_HEIGHT = 24;
const SINGLE_LINE = 16;
const FULL_FACE = Math.ceil(HIT * 7 / 5);

function sizeGroup(group: Group, height: number, limit: number, reserveRotation = false) {
  const square = reserveRotation && group.creature;
  const folded = group.count > 1 && height < HIT + group.count * SINGLE_LINE;
  const layers = folded ? 1 : group.count;
  const oneLine = height < HIT + layers * NAME_HEIGHT;
  const peek = layers ? Math.min(oneLine ? SINGLE_LINE : NAME_HEIGHT, height - HIT) : 0;
  const nameWidth = layers ? (oneLine ? 100 : 60) : 0;
  const available = height - layers * peek;
  const face = Math.min(limit, group.tapped && !square ? Math.floor(available * 7 / 5) : available);
  const width = Math.max(HIT, nameWidth, group.tapped ? face : Math.ceil(face * 5 / 7));
  const inset = square ? Math.max(0, (face - width) / 2) : 0;
  return { ...group, face, width: width + 2 * inset, folded, peek, layers, inset };
}
type Tile = ReturnType<typeof sizeGroup>;

function wrap(tiles: Tile[], width: number, separateLands: boolean) {
  const rows: Tile[][] = [];
  let used = 0;
  for (const tile of tiles) {
    const row = rows.at(-1);
    if (!row || used + GAP + tile.width > width || (separateLands && tile.land && !row[0].land)) {
      rows.push([tile]);
      used = tile.width;
    } else {
      row.push(tile);
      used += GAP + tile.width;
    }
  }
  return rows;
}

function fitRows(groups: Group[], room: number, height: number, permLimit: number, landLimit: number, stride: number) {
  const enchanted = groups.some(group => group.count);
  const minimum = HIT + (enchanted ? NAME_HEIGHT : 0);
  const maxRows = Math.max(1, Math.floor((height + GAP - 2 * INSET) / (minimum + GAP + stride)));
  const both = groups.some(g => g.land) && groups.some(g => !g.land);
  // Try the largest faces first. On short tables let lands share the last
  // row before resorting to horizontal overflow.
  const rowHeight = (n: number) => Math.max(HIT, Math.floor((height - 2 * INSET + GAP) / n) - GAP - stride);
  const size = (n: number, cap = permLimit) => groups.map(group =>
    sizeGroup(group, rowHeight(n), Math.min(cap, group.land ? landLimit : permLimit)));
  const shrinkToFit = (n: number, minFace: number) => {
    const rows = (cap: number) => wrap(size(n, cap), room, false);
    if (rows(minFace).length > n) return null;
    let lo = minFace;
    let hi = permLimit;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (rows(mid).length <= n) lo = mid;
      else hi = mid - 1;
    }
    return rows(lo);
  };
  const needsSpace = groups.some(group => group.count > 1 && FULL_FACE + group.count * NAME_HEIGHT > rowHeight(2));
  const split = both && !needsSpace && (enchanted ? rowHeight(2) >= FULL_FACE + NAME_HEIGHT : height >= 158);
  for (let n = split ? 2 : 1; n <= maxRows; n++) {
    const tiles = size(n);
    const separate = wrap(tiles, room, true);
    if (separate.length <= n) return separate;
    // On a mixed row, leave room for creatures to turn sideways in place
    // if we can keep full touch targets and the same number of rows.
    const heightPerRow = rowHeight(n);
    if (both && heightPerRow >= FULL_FACE) {
      const reserved = groups.map(group => sizeGroup(group, heightPerRow,
        group.land ? landLimit : permLimit, true));
      const stable = wrap(reserved, room, false);
      if (stable.length <= n) return stable;
    }
    const mixed = wrap(tiles, room, false);
    if (mixed.length <= n) return mixed;
    // Keep the host readable before spending another row on its Aura.
    if (enchanted && heightPerRow >= FULL_FACE + NAME_HEIGHT && rowHeight(n + 1) < FULL_FACE + NAME_HEIGHT) {
      const readable = shrinkToFit(n, FULL_FACE);
      if (readable) return readable;
    }
    // Keep individual Aura names exposed if the next row would force a picker.
    if (tiles.some(tile => !tile.folded && tile.count > 1 && FULL_FACE + tile.count * NAME_HEIGHT > rowHeight(n + 1))) {
      const expanded = shrinkToFit(n, Math.max(FULL_FACE, Math.ceil(permLimit * .85)));
      if (expanded) return expanded;
    }
  }

  // Smaller faces still get a full 44px slot.
  const compact = shrinkToFit(maxRows, HIT);
  if (compact) return compact;

  // Minimize excess width while keeping each whole host on one row.
  const tiles = size(maxRows, FULL_FACE);
  let lo = room;
  let hi = tiles.reduce((sum, tile) => sum + tile.width + GAP, 0);
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (wrap(tiles, mid, false).length > maxRows) lo = mid + 1;
    else hi = mid;
  }
  return wrap(tiles, hi, false);
}

function packSeat(seat: HTMLElement, width: number, height: number) {
  const groups = readGroups(seat);
  if (!groups.length) return 0;
  const styles = getComputedStyle(seat);
  const permLimit = parseFloat(styles.getPropertyValue('--perm-limit'));
  const landLimit = parseFloat(styles.getPropertyValue('--land-limit'));
  const room = width - 2 * INSET;
  // Reserve travel in each row before selection, so a tap moves only the
  // participant and its Auras. The slot itself remains the hit-test anchor.
  const stride = groups.some(group => group.creature) ? Math.min(7, Math.max(0, height - HIT - 2 * INSET)) : 0;
  const rows = fitRows(groups, room, height, permLimit, landLimit, stride);
  const widths = rows.map(row => row.reduce((sum, tile) => sum + tile.width + GAP, -GAP));
  const contentWidth = Math.max(room, ...widths);
  const opponent = seat.dataset.zone === 'opp-board';
  if (opponent) {
    rows.reverse();
    widths.reverse();
  }
  const pitch = (height + GAP - 2 * INSET) / rows.length;
  const roomY = pitch - GAP - stride;
  rows.forEach((row, i) => {
    let x = INSET + Math.floor((contentWidth - widths[i]) / 2);
    for (const { element, slot, auras, face, width, folded, peek, layers, tapped, inset, participating } of row) {
      element.style.left = x + inset + 'px';
      const center = INSET + i * pitch + roomY / 2;
      const rest = center + (opponent ? 0 : stride);
      slot.style.setProperty('--face-h', face + 'px');
      const visibleH = Math.max(HIT, tapped ? face * 5 / 7 : face);
      const slack = (roomY - visibleH - layers * peek) / 2;
      const step = participating ? Math.min(13, stride + Math.max(0, Math.floor(slack) - 15)) : 0;
      element.style.top = Math.round(rest + (opponent ? step : -step)) + 'px';
      const caption = slot.dataset.name && (tapped || face < 110) && slack >= 15;
      slot.classList.toggle('has-caption', !!caption && (width - 2 * inset >= 75 || row.length === 1));
      slot.style.setProperty('--caption-w', row.length === 1 ? '158px' : '100%');
      if (auras) {
        element.style.width = width - 2 * inset + 'px';
        element.style.setProperty('--aura-peek', peek + 'px');
        element.classList.toggle('is-single-line', peek < NAME_HEIGHT);
        if (folded !== (auras.popover != null)) {
          const focus = element.contains(document.activeElement);
          auras.popover = folded ? 'auto' : null;
          if (focus && !slot.contains(document.activeElement)) {
            element.querySelector<HTMLElement>(folded ? '.sh-aura-more' : '.sh-aura-tuck')?.focus({ preventScroll: true });
          }
        }
      }
      x += width + GAP;
    }
  });
  return contentWidth - room;
}

// Save one visible object per scrolling seat across both shell replacement
// and reflow. A focused card takes precedence over the leftmost visible one.
export function rememberBattlefield(root: HTMLElement) {
  const anchors = Array.from(root.querySelectorAll<HTMLElement>('.sh-seat-board'), seat => {
    const focused = seat.querySelector<HTMLElement>('[data-object-id]:focus');
    const linked = seat.querySelector<HTMLElement>('.is-linked > button');
    const anchor = focused?.closest<HTMLElement>('.sh-lane > *') ?? (seat.scrollLeft
      ? Array.from(seat.querySelectorAll<HTMLElement>('.sh-lane > *'))
        .filter(group => group.offsetLeft >= seat.scrollLeft)
        .sort((a, b) => a.offsetLeft - b.offsetLeft)[0]
      : linked?.closest<HTMLElement>('.sh-lane > *'));
    return {
      id: focused?.dataset.objectId ?? anchor?.querySelector<HTMLElement>('.sh-card-slot > button')?.dataset.objectId,
      focus: !!focused,
      inset: anchor ? anchor.offsetLeft - seat.scrollLeft : 0,
    };
  });
  return () => {
    for (const { id, focus, inset } of anchors) {
      if (!id) continue;
      const button = root.querySelector<HTMLElement>(`.sh-lane [data-object-id="${CSS.escape(id)}"]`);
      const group = button?.closest<HTMLElement>('.sh-lane > *');
      const seat = group?.closest<HTMLElement>('.sh-seat-board');
      if (!group || !seat || !button) continue;
      const target = button.offsetWidth ? button : group.querySelector<HTMLElement>('.sh-aura-more, .sh-land-card');
      if (focus && target && document.activeElement !== target) target.focus({ preventScroll: true });
      const maxInset = Math.max(0, seat.clientWidth - group.offsetWidth);
      seat.scrollLeft = group.offsetLeft - Math.max(0, Math.min(inset, maxInset));
    }
  };
}

export function packBattlefield(field: HTMLElement): void {
  const seats = Array.from(field.querySelectorAll<HTMLElement>('.sh-seat-board'));
  const preview = field.querySelector<HTMLElement>('.sh-spell-preview');
  // On a busy table, dock next to the lighter seat so the crowded rows
  // (and their scroll positions) stay exactly where they were.
  let dock: HTMLElement | undefined;
  if (preview) {
    if (seats.some(seat => seat.classList.contains('is-crowded'))) {
      const count = (seat: HTMLElement) => seat.querySelectorAll('.sh-lane > *').length;
      dock = count(seats[0]) <= count(seats[1]) ? seats[0] : seats[1];
    }
    preview.dataset.dock = dock?.dataset.zone ?? '';
    preview.style.maxWidth = '';
  }
  for (const seat of seats) {
    let reserve = preview && (!dock || seat === dock) ? preview.offsetWidth + 6 : 0;
    const overflow = packSeat(seat, field.clientWidth - reserve, seat.clientHeight);
    // If both sides are crowded, trade spare preview width for whole
    // cards before introducing a horizontal scrollbar.
    if (overflow && preview && seat === dock) {
      const minWidth = field.clientHeight < 340 ? 170 : 100;
      preview.style.maxWidth = Math.max(minWidth, preview.offsetWidth - overflow) + 'px';
      reserve = preview.offsetWidth + 6;
      packSeat(seat, field.clientWidth - reserve, seat.clientHeight);
    }
    seat.style.setProperty('--preview-space', reserve + 'px');
  }
}
