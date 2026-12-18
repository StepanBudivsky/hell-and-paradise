const isAdvancedPeak = (prev, cur, next, type, tolerance = 10) => {
  if (prev === undefined || next === undefined) return false;

  // Для піків (Bearish) орієнтуємось на стелю 100
  // Для впадин (Bullish) орієнтуємось на підлогу 0
  const level = type === "peak" ? 100 : 0;
  
  const distPrev = Math.abs(prev - level);
  const distCur = Math.abs(cur - level);
  const distNext = Math.abs(next - level);

  // Перевірка на V-подібну форму (для 100 це перевернута V)
  const isVShape = (distPrev + distNext) / 2 > distCur;
  
  // Наскільки близько ми підійшли до екстремуму (0 або 100)
  const isClose = distCur <= tolerance; 
  
  // Чи був підхід чітким (поточна точка ближче до рівня, ніж попередня)
  const isSignificant = distCur < (distPrev * 0.99); 
  
  // Підтвердження відскоку (наступна точка далі від рівня, ніж поточна)
  const strongBounce = distNext > distCur;

  return isVShape && isClose && isSignificant && strongBounce;
};

/**
 * Каузальний пошук дивергенцій RSI з перевіркою ціни.
 *
 * Ведмежа: два СУСІДНІ піки RSI, другий нижчий щонайменше на rsiDiffMin і не нижче bearishMinRsi,
 *          а максимум ціни біля другого піка ВИЩИЙ, ніж біля першого.
 * Бича:    дві СУСІДНІ впадини RSI, друга вища щонайменше на rsiDiffMin і не вище bullishMaxRsi,
 *          а мінімум ціни біля другої впадини НИЖЧИЙ, ніж біля першої.
 *
 * Пік на свічці k стає відомим на закритті свічки k+1 (потрібен наступний бар).
 * Тому confirmIndex = k+1 — саме на цій свічці сигнал уже існує і саме її індекс/час
 * використовує аналізатор RSI. Майбутнє не використовується.
 */
function findAllRSIDivergences(
  rsiData,
  priceData,
  {
    rsiDiffMin = 3,           // Мінімальна різниця RSI між піками
    priceDiffMinPct = 0.0005, // Ціна має зробити новий екстремум мінімум на 0.05% (відсоток, а не абсолют)
    bearishMinRsi = 60,       // Ведмежа: другий пік RSI не нижче цього значення
    bullishMaxRsi = 40,       // Бича: друга впадина RSI не вище цього значення
    minPeakGap = 3,           // Піки ближче за стільки свічок зливаємо (лишається екстремальніший)
    maxPeakGap = 40           // Піки далі за стільки свічок не порівнюємо
  } = {}
) {
  const results = {
    bearish: [],
    bullish: []
  };

  if (!Array.isArray(rsiData) || !Array.isArray(priceData) || rsiData.length < 20) {
    return results;
  }

  // Індекс свічки за часом (RSI може бути коротшим за свічки, тому не покладаємось на однакові індекси)
  const priceIdxByTime = new Map();
  for (let i = 0; i < priceData.length; i++) {
    priceIdxByTime.set(priceData[i].time, i);
  }

  // Екстремум ціни у вікні [idx-1, idx+1] навколо піка RSI (idx+1 — свічка підтвердження, вона вже відома)
  const pricePointAround = (rsiPoint, type) => {
    const pi = priceIdxByTime.get(rsiPoint.time);
    if (pi === undefined) return null;

    const from = Math.max(0, pi - 1);
    const to = Math.min(priceData.length - 1, pi + 1);

    let best = null;
    for (let j = from; j <= to; j++) {
      const candle = priceData[j];
      const v = type === "bearish" ? candle.high : candle.low;
      if (best === null || (type === "bearish" ? v > best.value : v < best.value)) {
        best = { time: candle.time, value: v, candle };
      }
    }
    return best;
  };

  let lastPeak = null;   // останній прийнятий пік RSI
  let lastTrough = null; // остання прийнята впадина RSI

  for (let c = 2; c < rsiData.length; c++) { // c = свічка підтвердження
    const k = c - 1;                         // кандидат на пік/впадину
    const prev = rsiData[k - 1].value;
    const cur = rsiData[k].value;
    const next = rsiData[c].value;

    // ——— Локальний максимум (Peak) → ведмежа ———
    if (cur > prev && cur > next) {
      const peak = { ...rsiData[k], index: k };

      if (lastPeak && k - lastPeak.index < minPeakGap) {
        // Надто близько до попереднього піка: лишаємо екстремальніший, сигналу немає
        if (cur > lastPeak.value) lastPeak = peak;
      } else {
        if (lastPeak && k - lastPeak.index <= maxPeakGap) {
          const rsiDiff = lastPeak.value - cur;

          if (rsiDiff >= rsiDiffMin && cur >= bearishMinRsi) {
            const p1 = pricePointAround(lastPeak, "bearish");
            const p2 = pricePointAround(peak, "bearish");

            // Ціна робить Higher High, а RSI — Lower High
            if (p1 && p2 && p2.value > p1.value * (1 + priceDiffMinPct)) {
              results.bearish.push({
                type: "bearish",
                rsiPoints: [lastPeak, peak],
                pricePoints: [p1, p2],
                confirmIndex: c
              });
            }
          }
        }
        lastPeak = peak;
      }
    }

    // ——— Локальний мінімум (Trough) → бича ———
    if (cur < prev && cur < next) {
      const trough = { ...rsiData[k], index: k };

      if (lastTrough && k - lastTrough.index < minPeakGap) {
        if (cur < lastTrough.value) lastTrough = trough;
      } else {
        if (lastTrough && k - lastTrough.index <= maxPeakGap) {
          const rsiDiff = cur - lastTrough.value;

          if (rsiDiff >= rsiDiffMin && cur <= bullishMaxRsi) {
            const p1 = pricePointAround(lastTrough, "bullish");
            const p2 = pricePointAround(trough, "bullish");

            // Ціна робить Lower Low, а RSI — Higher Low
            if (p1 && p2 && p2.value < p1.value * (1 - priceDiffMinPct)) {
              results.bullish.push({
                type: "bullish",
                rsiPoints: [lastTrough, trough],
                pricePoints: [p1, p2],
                confirmIndex: c
              });
            }
          }
        }
        lastTrough = trough;
      }
    }
  }

  return results;
}

export function findDivergencesWithMarkers(rsiData, priceData, config = {}) {
  // 1. Отримуємо всі дивергенції (каузальна логіка з перевіркою ціни)
  const results = findAllRSIDivergences(rsiData, priceData, config);
  
  const markers = [];
  const uniqueDivergenceIndices = []; // Масив {type, index}, index = СВІЧКА ПІДТВЕРДЖЕННЯ
  const processedTimes = new Set();
  const processedIndices = new Set(); // Для унікальності індексів

  // Допоміжна функція для обробки результатів
  const processDivs = (divArray, type) => {
    divArray.forEach(div => {
      const priceEndPoint = div.pricePoints[1];

      // Індекс сигналу = свічка підтвердження (на ній сигнал уже відомий)
      if (!processedIndices.has(div.confirmIndex)) {
        uniqueDivergenceIndices.push({
          type: type,
          index: div.confirmIndex
        });
        processedIndices.add(div.confirmIndex);
      }

      // Маркер для графіку лишається на свічці другого екстремуму ціни
      if (!processedTimes.has(priceEndPoint.time)) {
        const isBear = type === "bearish";
        markers.push({
          time: priceEndPoint.time,
          position: isBear ? "aboveBar" : "belowBar",
          color: isBear ? "#FF5252" : "#00E676",
          shape: isBear ? "arrowDown" : "arrowUp",
          text: isBear ? "Bear Div" : "Bull Div",
          size: 2
        });
        processedTimes.add(priceEndPoint.time);
      }
    });
  };

  // Обробляємо обидва типи
  processDivs(results.bearish, "bearish");
  processDivs(results.bullish, "bullish");

  // Сортуємо маркери по часу для коректного відображення
  markers.sort((a, b) => a.time - b.time);

  return {
    divergences: results,        // Об'єкт з детальними точками {bearish: [], bullish: []}
    markers: markers,            // Масив для chartSeries.setMarkers()
    uniqueDivergenceIndices: uniqueDivergenceIndices // Масив {type, index}, index = свічка підтвердження
  };
}