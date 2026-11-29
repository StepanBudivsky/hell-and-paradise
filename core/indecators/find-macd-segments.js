export function findMacdSegments(histogram, PROM_FACTOR, MIN_SEG_LEN, MIN_DISTANCE) {
  if (!Array.isArray(histogram) || histogram.length < 3) {
    return Array.isArray(histogram) 
      ? histogram.map(p => ({ time: p.time, value: p.value > 0 ? p.value * 2 : (p.value < 0 ? p.value * 2 : 0), color: 'transparent' })) 
      : [];
  }

  const len = histogram.length;
  // Створюємо результат ОДИН раз. Одразу модифікуємо value, щоб не бігати масивом в кінці.
  const result = new Array(len);
  for (let i = 0; i < len; i++) {
    const p = histogram[i];
    let val = p.value;
    if (val > 0) val *= 2;
    else if (val < 0) val *= 2;
    
    result[i] = { 
      time: p.time, 
      value: val, 
      color: 'transparent' 
    };
  }

  let s = 0;
  // Використовуємо один масив для піків, щоб не створювати нові в кожному циклі (reusable array)
  const peaks = [];

  while (s < len) {
    const startVal = histogram[s].value;
    if (startVal === 0) { s++; continue; }
    
    const sign = startVal > 0 ? 1 : -1;
    let e = s;
    
    // Знаходимо межі сегмента
    while (e + 1 < len && histogram[e + 1].value * sign > 0) {
      e++;
    }

    const segLen = e - s + 1;
    if (segLen >= MIN_SEG_LEN) {
      // Пошук min/max в сегменті для порогу
      let segMax = -Infinity, segMin = Infinity;
      for (let k = s; k <= e; k++) {
        const v = histogram[k].value;
        if (v > segMax) segMax = v;
        if (v < segMin) segMin = v;
      }
      
      const promThreshold = Math.abs(segMax - segMin) * PROM_FACTOR;
      peaks.length = 0; // Очищуємо масив піків перед використанням

      // Шукаємо піки
      for (let k = s + 1; k <= e - 1; k++) {
        const prev = histogram[k - 1].value;
        const cur = histogram[k].value;
        const next = histogram[k + 1].value;

        if (sign > 0) {
          if (cur > prev && cur > next) {
            if (cur - Math.max(prev, next) >= promThreshold) {
              peaks.push({ idx: k, value: cur });
            }
          }
        } else {
          if (cur < prev && cur < next) {
            if (Math.min(prev, next) - cur >= promThreshold) {
              peaks.push({ idx: k, value: cur });
            }
          }
        }
      }

      // Фільтрація дистанції та зафарбовування
      if (peaks.length >= 2) {
        const filt = []; // Можна теж зробити reusable, але peaks — основне навантаження
        for (let i = 0; i < peaks.length; i++) {
          const p = peaks[i];
          if (filt.length === 0) {
            filt.push(p);
            continue;
          }
          
          const last = filt[filt.length - 1];
          if (p.idx - last.idx < MIN_DISTANCE) {
            if ((sign > 0 && p.value > last.value) || (sign < -0 && p.value < last.value)) {
              filt[filt.length - 1] = p;
            }
          } else {
            filt.push(p);
          }
        }

        if (filt.length >= 2) {
          for (let i = 0; i < filt.length - 1; i++) {
            const from = filt[i].idx + 1;
            const to = filt[i + 1].idx - 1;
            for (let k = from; k <= to; k++) {
              result[k].color = '#6009ecff';
            }
          }
        }
      }
    }
    s = e + 1;
  }

  return result;
}

/**
 * Каузальний пошук дивергенцій гістограми MACD з перевіркою ціни.
 *
 * Бичача  (U2005): у від'ємному сегменті друга впадина гістограми мілкіша за першу,
 *                  а мінімум ціни біля другої впадини НИЖЧИЙ, ніж біля першої.
 * Ведмежа (U2006): у додатному сегменті другий пік гістограми нижчий за перший,
 *                  а максимум ціни біля другого піку ВИЩИЙ, ніж біля першого.
 *
 * Пік на свічці k стає відомим на закритті свічки k+1 (потрібен наступний бар).
 * Тому поле index у результаті = індекс свічки ПІДТВЕРДЖЕННЯ (k+1) — саме тоді сигнал вже існує.
 * Усі пороги рахуються лише по даних до цієї свічки: майбутнє не використовується.
 *
 * @returns {Array<{type: "bullish"|"bearish", index: number, p1: {idx, value}, p2: {idx, value}}>}
 */
export function findMacdDivergences(histogram, klines, {
  minPeakFactor = 0.5,        // пік має бути >= 50% середнього |гістограми| до цього моменту (відсікає шум)
  minDistance = 3,            // мінімум барів між піками (ближчі зливаємо, лишаємо екстремальніший)
  maxDistance = 40,           // максимум барів між піками (далекі пари не порівнюємо)
  minHistDrop = 0.1,          // другий пік слабший за перший щонайменше на 10%
  minPriceDiffPct = 0.0005    // ціна має зробити новий екстремум щонайменше на 0.05%
} = {}) {
  const result = [];
  if (!Array.isArray(histogram) || !Array.isArray(klines) || histogram.length < 5) return result;

  // Індекс свічки за часом: гістограма MACD може бути коротшою за свічки (розгін), тому не покладаємось на однакові індекси
  const klineIdxByTime = new Map();
  for (let i = 0; i < klines.length; i++) klineIdxByTime.set(klines[i].time, i);

  // Найвища/найнижча ціна у вікні [idx-1, idx+1] навколо піка гістограми
  const priceAround = (histIdx, isHigh) => {
    const ki = klineIdxByTime.get(histogram[histIdx].time);
    if (ki === undefined) return null;
    const from = Math.max(0, ki - 1);
    const to = Math.min(klines.length - 1, ki + 1);
    let best = isHigh ? -Infinity : Infinity;
    for (let j = from; j <= to; j++) {
      best = isHigh ? Math.max(best, klines[j].high) : Math.min(best, klines[j].low);
    }
    return best;
  };

  let absSum = Math.abs(histogram[0].value);
  let segSign = Math.sign(histogram[0].value);
  let lastPeak = null; // останній прийнятий пік у поточному знаковому сегменті

  for (let c = 1; c < histogram.length; c++) { // c = свічка підтвердження
    absSum += Math.abs(histogram[c].value);

    // Перетин нуля = новий сегмент, порівнювати з піками минулого сегмента не можна
    const cSign = Math.sign(histogram[c].value);
    if (cSign !== segSign) {
      segSign = cSign;
      lastPeak = null;
    }

    const k = c - 1; // кандидат на пік
    if (k < 1) continue;

    const prev = histogram[k - 1].value;
    const cur = histogram[k].value;
    const next = histogram[c].value;

    const sign = Math.sign(cur);
    if (sign === 0 || Math.sign(prev) !== sign || Math.sign(next) !== sign) continue;

    const isPeak = sign > 0 ? (cur > prev && cur > next) : (cur < prev && cur < next);
    if (!isPeak) continue;

    // Поріг значущості по середньому до поточної свічки (без майбутнього)
    const avgAbs = absSum / (c + 1);
    if (Math.abs(cur) < minPeakFactor * avgAbs) continue;

    const peak = { idx: k, value: cur };

    // Занадто близько до попереднього піка: лишаємо екстремальніший, сигналу немає
    if (lastPeak && k - lastPeak.idx < minDistance) {
      if (Math.abs(cur) > Math.abs(lastPeak.value)) lastPeak = peak;
      continue;
    }

    if (lastPeak && k - lastPeak.idx <= maxDistance) {
      const p1 = lastPeak;
      const p2 = peak;

      // Гістограма слабшає
      const histWeaker = Math.abs(p2.value) <= Math.abs(p1.value) * (1 - minHistDrop);

      if (histWeaker) {
        if (sign > 0) {
          // Ведмежа: ціна робить вищий максимум
          const h1 = priceAround(p1.idx, true);
          const h2 = priceAround(p2.idx, true);
          if (h1 !== null && h2 !== null && h2 > h1 * (1 + minPriceDiffPct)) {
            result.push({ type: "bearish", index: c, p1, p2 });
          }
        } else {
          // Бичача: ціна робить нижчий мінімум
          const l1 = priceAround(p1.idx, false);
          const l2 = priceAround(p2.idx, false);
          if (l1 !== null && l2 !== null && l2 < l1 * (1 - minPriceDiffPct)) {
            result.push({ type: "bullish", index: c, p1, p2 });
          }
        }
      }
    }

    lastPeak = peak;
  }

  return result;
}