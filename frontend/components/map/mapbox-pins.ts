/**
 * DOM builders for Mapbox hover popups, selected cafe pins, and user GPS marker.
 */

export function buildHoverPopupNode(props: {
  name: string;
  subdistrict: string;
  wifi_speed_mbps: number;
  display_score: string;
}): HTMLDivElement {
  const popupNode = document.createElement('div');
  popupNode.style.padding = '8px 10px';
  popupNode.style.maxWidth = '210px';
  popupNode.style.fontFamily = 'var(--font-sans), system-ui, sans-serif';

  const titleEl = document.createElement('h4');
  titleEl.textContent = props.name;
  titleEl.style.fontWeight = '700';
  titleEl.style.fontSize = '13px';
  titleEl.style.color = '#111827';
  titleEl.style.margin = '0 0 3px 0';

  const subEl = document.createElement('p');
  subEl.textContent = props.subdistrict || 'Kota Bogor';
  subEl.style.fontSize = '11px';
  subEl.style.color = '#6B7280';
  subEl.style.margin = '0 0 6px 0';

  const metaRow = document.createElement('div');
  metaRow.style.display = 'flex';
  metaRow.style.justifyContent = 'space-between';
  metaRow.style.gap = '10px';
  metaRow.style.fontSize = '11px';
  metaRow.style.fontWeight = '700';
  metaRow.style.color = '#005B54';
  metaRow.style.borderTop = '1px solid #E5E7EB';
  metaRow.style.paddingTop = '6px';

  const wifiEl = document.createElement('span');
  wifiEl.textContent = props.wifi_speed_mbps ? `WiFi ${props.wifi_speed_mbps} Mbps` : 'WiFi N/A';
  const scoreEl = document.createElement('span');
  scoreEl.textContent = `Skor: ${props.display_score}`;

  metaRow.appendChild(wifiEl);
  metaRow.appendChild(scoreEl);
  popupNode.appendChild(titleEl);
  popupNode.appendChild(subEl);
  popupNode.appendChild(metaRow);
  return popupNode;
}

export function buildSelectedPinElement(displayScore: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'custom-mapbox-pin';
  el.style.cursor = 'pointer';
  el.style.zIndex = '50';

  const wrapper = document.createElement('div');
  wrapper.style.display = 'flex';
  wrapper.style.flexDirection = 'column';
  wrapper.style.alignItems = 'center';
  wrapper.style.transform = 'scale(1.16)';
  wrapper.style.transition = 'transform 0.15s ease';
  wrapper.style.filter = 'drop-shadow(0 4px 10px rgba(0, 91, 84, 0.45))';

  const pill = document.createElement('div');
  pill.style.background = '#005B54';
  pill.style.color = '#ffffff';
  pill.style.fontFamily = 'var(--font-sans), system-ui, sans-serif';
  pill.style.fontSize = '11px';
  pill.style.fontWeight = '800';
  pill.style.padding = '4px 10px';
  pill.style.borderRadius = '9999px';
  pill.style.border = '2px solid #ffffff';
  pill.style.whiteSpace = 'nowrap';
  pill.style.boxShadow = '0 0 0 3px rgba(16, 185, 129, 0.45)';
  pill.textContent = displayScore;

  const arrow = document.createElement('div');
  arrow.style.width = '0';
  arrow.style.height = '0';
  arrow.style.borderLeft = '5px solid transparent';
  arrow.style.borderRight = '5px solid transparent';
  arrow.style.borderTop = '6px solid #005B54';
  arrow.style.marginTop = '-1px';

  wrapper.appendChild(pill);
  wrapper.appendChild(arrow);
  el.appendChild(wrapper);
  return el;
}

export function buildUserLocationElements(): {
  markerEl: HTMLDivElement;
  popupEl: HTMLDivElement;
} {
  const markerEl = document.createElement('div');
  markerEl.className =
    'w-5 h-5 rounded-full bg-sky-600 border-2 border-white shadow-lg ring-4 ring-sky-400/40 animate-pulse';

  const popupEl = document.createElement('div');
  popupEl.style.fontFamily = 'var(--font-sans), system-ui, sans-serif';
  popupEl.style.fontSize = '12px';
  popupEl.style.fontWeight = '700';
  popupEl.style.color = '#0369a1';
  popupEl.textContent = 'Lokasi Anda Saat Ini';

  return { markerEl, popupEl };
}
