// 50 דמויות שחקנים, באותה שפה כמו לוח ההשראה. אינדקס 0–49 בסדרה הראשונה;
// 50 ומעלה = אותה דמות (i % 50) עם מסגרת בצבע אחר.
const N = "#2A1463";
const SK = ["#FFDCC2", "#F2BE94", "#D39463", "#A0643A", "#6B4126"];
const HC = ["#3A2418", "#7A4A22", "#F2C14E", "#D8D2E6", "#FF2E88", "#12C9B5", "#FF7A2F", "#1B0C45"];
const PC = ["#FF2E88", "#FFC531", "#12C9B5", "#FF7A2F", "#FFF4E2"];
const st = `stroke="${N}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"`;
export const AVATAR_COUNT = 50;
export const avTile = (i) => PC[(((i | 0) % 50) + 50) % 50 % 5];
// צבע המסגרת לפי הסדרה: ראשונה סגול לילה, שנייה צהוב, שלישית טורקיז...
const FRAMES = [N, "#FFC531", "#12C9B5", "#FF2E88", "#FF7A2F"];
export const avFrame = (i) => FRAMES[Math.floor(Math.max(0, i | 0) / 50) % FRAMES.length];

function draw(i) {
  const h=i%14,a=(i*5+Math.floor(i/14))%9,e=(i*3+1)%6,sk=SK[(i*2+Math.floor(i/5))%5],hc=HC[(i*3+Math.floor(i/7))%8],tile=PC[i%5];
  let sh=PC[(i+2+Math.floor(i/5))%5];if(sh===tile)sh=PC[(PC.indexOf(sh)+1)%5];
  let acc=PC[(i+3)%5];if(acc===sh||acc===tile)acc=PC[(i+4)%5];if(acc===sh||acc===tile)acc=PC[(i+1)%5];
  const crop=`<path d="M18 28c0-9 6-15 14-15s14 6 14 15c-3-4-8-6-14-6s-11 2-14 6z" fill="${hc}" ${st}/>`;
  const bangs=`<path d="M18 29c-1-10 6-16 14-16 9 0 15 6 14 15-6 0-14-2-18-8-2 4-5 7-10 9z" fill="${hc}" ${st}/>`;
  const long=`<path d="M16 30c0-11 7-18 16-18s16 7 16 18v15c0 2-2 3-4 3H20c-2 0-4-1-4-3z" fill="${hc}" ${st}/>`;
  let back="",front="";
  switch(h){
    case 0:front=crop;break;
    case 1:back=long;front=bangs;break;
    case 2:back=`<circle cx="32" cy="27" r="19" fill="${hc}" ${st}/>`;break;
    case 3:back=`<circle cx="32" cy="12" r="5.5" fill="${hc}" ${st}/>`;front=crop;break;
    case 4:front=`<path d="M18 27l1-8 4 3 2-7 4 5 3-7 3 7 4-5 2 7 4-3 1 8c-4-3-9-4-14-4s-10 1-14 4z" fill="${hc}" ${st}/>`;break;
    case 5:front=`<path d="M25 21q3-3 7-3" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="2.4" stroke-linecap="round"/>`;break;
    case 6:back=`<circle cx="15" cy="33" r="5.5" fill="${hc}" ${st}/><circle cx="49" cy="33" r="5.5" fill="${hc}" ${st}/>`;front=bangs;break;
    case 7:front=`<path d="M28 21c0-6 2-10 4-12 2 2 4 6 4 12z" fill="${hc}" ${st}/>`;break;
    case 8:front=crop+`<path d="M25 17q7-5 14 0q-7 3-14 0z" fill="${acc}" ${st}/>`;break;
    case 9:front=`<circle cx="32" cy="11" r="3.8" fill="#FFF4E2" ${st}/><path d="M17 26c0-9 7-14 15-14s15 5 15 14z" fill="${acc}" ${st}/><rect x="16" y="22" width="32" height="6" rx="3" fill="#FFF4E2" ${st}/>`;break;
    case 10:front=`<path d="M18 26c0-8 6-13 14-13s14 5 14 13z" fill="${acc}" ${st}/><path d="M33 25h18c0 3-2 4-5 4H33z" fill="${acc}" ${st}/>`;break;
    case 11:back=`<ellipse cx="49" cy="25" rx="5" ry="9" transform="rotate(25 49 25)" fill="${hc}" ${st}/>`;front=crop;break;
    case 12:back=long;front=crop+`<path d="M18.5 23.5q13.5-8 27 0" fill="none" stroke="${acc}" stroke-width="4" stroke-linecap="round"/>`;break;
    case 13:front=crop+`<path d="M21 19l3-9 5 5 3-7 3 7 5-5 3 9z" fill="#FFC531" ${st}/>`;break;
  }
  const dot=x=>`<circle cx="${x}" cy="30" r="2.1" fill="${N}"/>`;
  const shut=x=>`<path d="M${x-2.6} 30.8q2.6-3 5.2 0" fill="none" ${st}/>`;
  const big=x=>`<circle cx="${x}" cy="30" r="3.4" fill="#fff" stroke="${N}" stroke-width="2"/><circle cx="${x}" cy="30.6" r="1.6" fill="${N}"/>`;
  const smile=`<path d="M27.5 36q4.5 4.2 9 0" fill="none" stroke="${N}" stroke-width="2.3" stroke-linecap="round"/>`;
  const eyes=[dot(26)+dot(38),shut(26)+shut(38),dot(26)+shut(38),big(26)+big(38),dot(26)+dot(38),shut(26)+shut(38)][e];
  const mouth=[smile,`<path d="M27.6 35.4h8.8q0 5.4-4.4 5.4t-4.4-5.4z" fill="${N}" stroke="${N}" stroke-width="1.8" stroke-linejoin="round"/><path d="M28.6 36.4h6.8" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>`,`<path d="M28 37.5q5 2 9-2" fill="none" ${st}/>`,`<ellipse cx="32" cy="37.6" rx="1.8" ry="2.3" fill="${N}"/>`,smile+`<path d="M30.2 39q1.8 4 3.6 0" fill="#FF2E88" stroke="${N}" stroke-width="2" stroke-linejoin="round"/>`,smile][e];
  let s=back;
  s+=`<path d="M9 64c0-11 9-17 23-17s23 6 23 17z" fill="${sh}" ${st}/><path d="M27 47.5q5 5 10 0" fill="none" ${st}/>`;
  s+=`<g class="hd"><rect x="28" y="40" width="8" height="8" fill="${sk}"/>`;
  s+=`<circle cx="18" cy="31" r="3.4" fill="${sk}" ${st}/><circle cx="46" cy="31" r="3.4" fill="${sk}" ${st}/>`;
  s+=`<circle cx="32" cy="30" r="14" fill="${sk}" ${st}/>`;
  if(i%3===0||a===8)s+=`<circle cx="23.5" cy="35" r="2.4" fill="#FF2E88" opacity=".35"/><circle cx="40.5" cy="35" r="2.4" fill="#FF2E88" opacity=".35"/>`;
  if(a===3)s+=`<path d="M19 32c1 9 6 13 13 13s12-4 13-13c-3 3-6 4-8 4-1-2-3-3-5-3s-4 1-5 3c-2 0-5-1-8-4z" fill="${hc}" ${st}/><ellipse cx="32" cy="38" rx="5.5" ry="3.6" fill="${sk}"/>`;
  if(a!==2)s+=eyes;
  s+=mouth;
  if(a===4)s+=`<path d="M26 34.5q3-2.5 6 0q3-2.5 6 0q-3 2.6-6 .6q-3 2-6-.6z" fill="${hc}" stroke="${N}" stroke-width="2" stroke-linejoin="round"/>`;
  if(a===7)s+=["22.5,33.5","25,35","23,36.5","41.5,33.5","39,35","41,36.5"].map(p=>{const[x,y]=p.split(",");return `<circle cx="${x}" cy="${y}" r=".9" fill="#7A4A22"/>`}).join("");
  if(a===1)s+=`<circle cx="26" cy="30" r="4.7" fill="#fff" fill-opacity=".25" ${st}/><circle cx="38" cy="30" r="4.7" fill="#fff" fill-opacity=".25" ${st}/><path d="M30.7 30h2.6" ${st}/>`;
  if(a===2)s+=`<rect x="20.5" y="26.5" width="10" height="7" rx="3" fill="${N}"/><rect x="33.5" y="26.5" width="10" height="7" rx="3" fill="${N}"/><path d="M30.5 28.5h3" ${st}/><path d="M23 28.5h3M36 28.5h3" stroke="#FFF4E2" stroke-width="1.6" stroke-linecap="round"/>`;
  s+=front;
  if(a===5)s+=`<path d="M17 31a15 15 0 0 1 30 0" fill="none" stroke="${N}" stroke-width="3.2"/><rect x="13" y="26.5" width="6.5" height="10" rx="3.2" fill="${acc}" ${st}/><rect x="44.5" y="26.5" width="6.5" height="10" rx="3.2" fill="${acc}" ${st}/>`;
  if(a===6)s+=`<circle cx="18" cy="36.5" r="2" fill="#FFC531" stroke="${N}" stroke-width="1.6"/><circle cx="46" cy="36.5" r="2" fill="#FFC531" stroke="${N}" stroke-width="1.6"/>`;
  s+="</g>";
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${s}</svg>`;
}

const cache = new Map();
export function avatarSvg(i) {
  const k = (((i | 0) % 50) + 50) % 50;
  if (!cache.has(k)) cache.set(k, draw(k));
  return cache.get(k);
}
