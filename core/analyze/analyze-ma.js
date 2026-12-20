import { calculateSlopeAngle, getLatestAndPreviousScenarios } from "../lib/mathematical-func.js";

const ma30Offset = 30; 
const ma10Offset = 10;

export function analyzeMA(analyzeData, dataMA10, dataMA30, dataBucketMA10, dataBucketMA30, dataKlines) {
    let previousID = "U2000";
    let currentID = "U2000";
    let scenariosID = [];

    let markerAllInOnePoint = [];
    let markerApproachAndReboundMA10 = [];
    let markerApproachAndReboundMA30 = [];
    let markerRetestMA10 = [];
    let markerRetestMA30 = [];

    // let countFakeRetestText = "";
    let countFakeRetestMA10 = 0;
    let countFakeRetestMA30 = 0;

    // ФІКС: стан положення ціни відносно MA (U9001-U9006). Сигнал пишемо тільки коли стан ЗМІНИВСЯ,
    // а не на кожній свічці тренду
    let lastPriceState = null;

    // ФІКС: середня відстань MA10-MA30 рахується по ковзному вікну МИНУЛИХ свічок
    // (було: по всьому масиву, тобто з майбутнім). dataMA[m] відповідає свічці m + (offset - 1)
    const GAP_AVG_WINDOW = 100;
    const gapPrefix = [0];
    const gapCountPrefix = [0];
    for (let k = 0; k < dataKlines.length; k++) {
        const m10 = dataMA10[k - (ma10Offset - 1)]?.value;
        const m30 = dataMA30[k - (ma30Offset - 1)]?.value;
        const valid = m10 !== undefined && m30 !== undefined;
        gapPrefix.push(gapPrefix[k] + (valid ? Math.abs(m10 - m30) : 0));
        gapCountPrefix.push(gapCountPrefix[k] + (valid ? 1 : 0));
    }
    // середня відстань за вікно, що закінчується на свічці c (включно)
    const rollingAvgGap = (c) => {
        const from = Math.max(0, c - GAP_AVG_WINDOW + 1);
        const cnt = gapCountPrefix[c + 1] - gapCountPrefix[from];
        return cnt > 0 ? (gapPrefix[c + 1] - gapPrefix[from]) / cnt : 0;
    };

    // ФІКС: косічка, флет і подвійний пробій тепер рахуються ТІЛЬКИ по минулому (без сканування вперед)
    const PIGTAIL_WINDOW = 10;          // вікно в свічках
    const PIGTAIL_CROSSES = 3;          // скільки перетинів MA10/MA30 у вікні
    const DOUBLE_BREAKOUT_WINDOW = 4;   // скільки свічок після пробою MA10 чекаємо пробій MA30
    let recentCrosses = [];             // перетини MA10/MA30 за останні PIGTAIL_WINDOW свічок
    let lastMa10Break = null;           // останній пробій тіла через MA10 { idx, direction }
    let wasFlat = false;                // чи був флет на попередній свічці (сигнал лише на початку)


    for (let i = 31; i < dataKlines.length; i++) {

        const prev = dataKlines[i - 2];
        const cur = dataKlines[i - 1];
        const next = i < dataKlines.length ? dataKlines[i] : null;

        const curr10 = dataMA10[i - ma10Offset]?.value;
        const curr30 = dataMA30[i - ma30Offset]?.value;

        const prev10 = dataMA10[i - ma10Offset - 1]?.value;
        const prev30 = dataMA30[i - ma30Offset - 1]?.value;

        const next10 = i - ma10Offset + 1 < dataMA10.length ? dataMA10[i - ma10Offset + 1]?.value : null;
        const next30 = i - ma30Offset + 1 < dataMA30.length ? dataMA30[i - ma30Offset + 1].value : null;

        if (!prev10 || !prev30) continue;

        // ——— Пам'ять про минуле (оновлюється на КОЖНІЙ свічці, до будь-яких continue) ———

        // перетини MA10/MA30 для косічки
        // (визначення перетину те саме, що в U9007/U9008: строго з боку prev, щоб рівність не давала хибних перетинів)
        if (prev10 < prev30 && curr10 >= curr30) {
            recentCrosses.push({ idx: i, type: "Golden Cross" });
        } else if (prev10 > prev30 && curr10 <= curr30) {
            recentCrosses.push({ idx: i, type: "Death Cross" });
        }
        while (recentCrosses.length > 0 && recentCrosses[0].idx <= i - PIGTAIL_WINDOW) {
            recentCrosses.shift();
        }

        // пробій тіла через MA10 для подвійного пробою
        // ФІКС: напрямок за справжнім переходом: тіло містить MA І закриття по той бік (isBodyCrossed* сам лише фільтрує тренд highs/lows,
        // тому для внутрішньої свічки обидві функції могли бути істинними одночасно)
        let direction10 = null;
        if (isBodyCrossedUp(prev, cur, next, prev10, curr10, next10) && cur.close > curr10) {
            direction10 = "знизу верх";
        } else if (isBodyCrossedDown(prev, cur, next, prev10, curr10, next10) && cur.close < curr10) {
            direction10 = "зверху вниз";
        }
        if (direction10) lastMa10Break = { idx: i, direction: direction10 };

        // ——— КОСІЧКА: PIGTAIL_CROSSES перетинів за останні PIGTAIL_WINDOW свічок ———
        if (recentCrosses.length >= PIGTAIL_CROSSES) {
            const lastCross = recentCrosses[recentCrosses.length - 1].type;
            recentCrosses = []; // наступну косічку рахуємо з нуля

            previousID = currentID;
            currentID = lastCross === "Golden Cross" ? "U9009" : "U9010";
            scenariosID.push({time: dataKlines[i].time, id: currentID});

            countFakeRetestMA10 = 0;
            countFakeRetestMA30 = 0;

            markerRetestMA10 = [];
            markerApproachAndReboundMA10 = [];
            markerRetestMA30 = [];
            markerApproachAndReboundMA30 = [];

            continue;
        }

        // ——— ФЛЕТ (поріг 3 торкання з 5 останніх свічок, що закінчуються на i) ———
        const flatStatus = checkFlatRange(i, dataKlines, dataMA10, dataMA30, { ma10Offset, ma30Offset }, 3);

        if (flatStatus.isFlat) {
            // сигнал лише на початку флету, поки він триває — решту сценаріїв ігноруємо
            if (!wasFlat) {
                previousID = currentID;
                currentID = "U9014";
                scenariosID.push({time: dataKlines[i].time, id: "U9014"});
            }
            wasFlat = true;

            countFakeRetestMA10 = 0;
            countFakeRetestMA30 = 0;

            markerRetestMA10 = [];
            markerApproachAndReboundMA10 = [];
            markerRetestMA30 = [];
            markerApproachAndReboundMA30 = [];

            continue; 
        }
        wasFlat = false;

        // ——— ПОДВІЙНИЙ ПРОБІЙ: пробій MA30 у тому ж напрямку, що й недавній пробій MA10 ———
        if (lastMa10Break && i - lastMa10Break.idx <= DOUBLE_BREAKOUT_WINDOW) {
            const isUp = lastMa10Break.direction === "знизу верх";

            // ФІКС: пробій MA30 у тому ж напрямку (справжній перехід) і закриття свічки ЗА ОБОМА MA
            const crossed30 = isUp
                ? isBodyCrossedUp(prev, cur, next, prev30, curr30, next30) && cur.close > curr30
                : isBodyCrossedDown(prev, cur, next, prev30, curr30, next30) && cur.close < curr30;
            const closedBeyondBoth = isUp
                ? cur.close > Math.max(curr10, curr30)
                : cur.close < Math.min(curr10, curr30);
            const isDouble = crossed30 && closedBeyondBoth;

            if (isDouble) {
                // маркер лише якщо обидва пробої на тій самій свічці
                if (lastMa10Break.idx === i) {
                    markerAllInOnePoint = [{ time: cur.time, position: 'inBar', color: '#000000', shape: 'circle', size: 1, }];
                }

                if (lastMa10Break.direction === "знизу верх") { 
                    previousID = currentID;
                    currentID = "U9017";
                    scenariosID.push({time: dataKlines[i].time, id: "U9017"});
                } else { 
                    previousID = currentID;
                    currentID = "U9018";
                    scenariosID.push({time: dataKlines[i].time, id: "U9018"});
                }

                lastMa10Break = null; // пробій "використано"

                countFakeRetestMA10 = 0;
                countFakeRetestMA30 = 0;

                markerRetestMA10 = [];
                markerApproachAndReboundMA10 = [];
                markerRetestMA30 = [];
                markerApproachAndReboundMA30 = [];

                continue;
            }
        }

        if (isRetestBounce(prev, cur, next, prev10, curr10, next10)) {
            countFakeRetestMA10++;
            if (cur.low > curr10) { 
                previousID = currentID;
                currentID = "U9024";
                scenariosID.push({time: dataKlines[i].time, id: "U9024"});
                // --- ЛОГІКА ЛОНГ (Рітест підтримки) ---
                markerApproachAndReboundMA10.push({ time: cur.time, position: "belowBar", color: "#aaaaaa", shape: "arrowUp", text: "FR10", size: 2});
            } else if (cur.high < curr10) { 
                previousID = currentID;
                currentID = "U9023";
                scenariosID.push({time: dataKlines[i].time, id: "U9023"});
                // --- ЛОГІКА ШОРТ (Рітест опору) ---
                markerApproachAndReboundMA10.push({ time: cur.time, position: "aboveBar", color: "#aaaaaa", shape: "arrowDown", text: "FR10", size: 2});
            }
        }

        if (isRetestBounce(prev, cur, next, prev30, curr30, next30)) {
            countFakeRetestMA30++;
            if (cur.low > curr30) { 
                previousID = currentID;
                currentID = "U9026";
                scenariosID.push({time: dataKlines[i].time, id: "U9026"});
                // --- ЛОГІКА ЛОНГ (Рітест підтримки) ---
                markerApproachAndReboundMA30.push({ time: cur.time, position: "belowBar", color: "#aaaaaa", shape: "arrowUp", text: "FR30", size: 2});
            } else if (cur.high < curr30) { 
                previousID = currentID;
                currentID = "U9025";
                scenariosID.push({time: dataKlines[i].time, id: "U9025"});
                // --- ЛОГІКА ШОРТ (Рітест опору) ---
                markerApproachAndReboundMA30.push({ time: cur.time, position: "aboveBar", color: "#aaaaaa", shape: "arrowDown", text: "FR30", size: 2});
            }
        }

        // Визначаємо умови для великої відстані заздалегідь для зручності
        const averageDiff = rollingAvgGap(i - 1);
        const isBigGap = Math.abs(curr10 - curr30) >= averageDiff;

        // 2 i 4
        if (cur.high < curr10 && cur.high < curr30) {
            // ФІКС: новий стан = ID; сигнал лише якщо стан змінився (раніше порівнювали з "" і писали на кожній свічці)
            const newState = isBigGap ? "U9004" : "U9002"; // 4 : 2

            if (lastPriceState !== newState) {
                previousID = currentID;
                currentID = newState;
                scenariosID.push({time: dataKlines[i].time, id: newState});
                lastPriceState = newState;
            }
        } 
        // 1 i 3
        else if (cur.low > curr10 && cur.low > curr30) {
            const newState = isBigGap ? "U9003" : "U9001"; // 3 : 1

            if (lastPriceState !== newState) {
                previousID = currentID;
                currentID = newState;
                scenariosID.push({time: dataKlines[i].time, id: newState});
                lastPriceState = newState;
            }
        }

        // 7
        if (prev10 < prev30 && curr10 >= curr30) {
            previousID = currentID;
            currentID = "U9007";
            scenariosID.push({time: dataKlines[i].time, id: "U9007"});
            countFakeRetestMA10 = 0;
            countFakeRetestMA30 = 0;
            
            markerRetestMA10 = [];
            markerApproachAndReboundMA10 = [];
            markerRetestMA30 = [];
            markerApproachAndReboundMA30 = [];
            
            continue;
        } 

        // 8
        if (prev10 > prev30 && curr10 <= curr30) {
            previousID = currentID;
            currentID = "U9008";
            scenariosID.push({time: dataKlines[i].time, id: "U9008"});
            countFakeRetestMA10 = 0;
            countFakeRetestMA30 = 0;
            
            markerRetestMA10 = [];
            markerApproachAndReboundMA10 = [];
            markerRetestMA30 = [];
            markerApproachAndReboundMA30 = [];

            continue;
        }
        // 5 (ФІКС: дедуп за станом, а не за currentID, який змінюють інші сигнали)
        if (cur.low > curr30 && cur.high < curr10 && lastPriceState !== "U9005") {
            previousID = currentID;
            currentID = "U9005";
            scenariosID.push({time: dataKlines[i].time, id: "U9005"});
            lastPriceState = "U9005";
        }
        // 6
        if (cur.low > curr10 && cur.high < curr30 && lastPriceState !== "U9006") {
            previousID = currentID;
            currentID = "U9006";    
            scenariosID.push({time: dataKlines[i].time, id: "U9006"});    
            lastPriceState = "U9006";
        }
        // пружина
        if (cur.low <= curr10 && cur.high >= curr10 && cur.low <= curr30 && cur.high >= curr30) {
            previousID = currentID;
            currentID = "U9013";
            scenariosID.push({time: dataKlines[i].time, id: "U9013"}); 
            markerAllInOnePoint = [{ time: cur.time, position: 'inBar', color: '#000000', shape: 'circle', size: 1, }];
        }
        // пружина лонг: свічка зелена (строго, doji не рахуємо) і закрилась ВИЩЕ обох MA
        if (prev.low <= prev10 && prev.high >= prev10 && prev.low <= prev30 && prev.high >= prev30 && cur.close > cur.open && cur.close > Math.max(curr10, curr30)) {
            previousID = currentID;
            currentID = "U9027";
            scenariosID.push({time: dataKlines[i].time, id: "U9027"}); 
            markerAllInOnePoint = [{ time: cur.time, position: 'inBar', color: '#000000', shape: 'circle', size: 1, }];
        }   
        // пружина шорт: свічка червона (строго) і закрилась НИЖЧЕ обох MA
        if (prev.low <= prev10 && prev.high >= prev10 && prev.low <= prev30 && prev.high >= prev30 && cur.close < cur.open && cur.close < Math.min(curr10, curr30)) {
            previousID = currentID;
            currentID = "U9028";
            scenariosID.push({time: dataKlines[i].time, id: "U9028"}); 
            markerAllInOnePoint = [{ time: cur.time, position: 'inBar', color: '#000000', shape: 'circle', size: 1, }];
        }   

        if (prev.low <= prev10 && prev.high >= prev10 && cur.low <= curr10 && cur.high >= curr10 && (prev.low > prev30 || prev.high < prev30) && (cur.low > curr30 || cur.high < curr30)) {
            if (cur.low > curr30) {
                previousID = currentID;
                currentID = "U9011";
                scenariosID.push({time: dataKlines[i].time, id: "U9011"}); 
            }
            if (cur.high < curr30) {
                previousID = currentID;
                currentID = "U9012";
                scenariosID.push({time: dataKlines[i].time, id: "U9012"}); 
            }
        }

        if ((isBodyCrossedUp(prev, cur, next, prev10, curr10, next10) || isBodyCrossedDown(prev, cur, next, prev10, curr10, next10)) && cur.low > curr30) {
            previousID = currentID;
            currentID = "U9015";
            scenariosID.push({time: dataKlines[i].time, id: "U9015"}); 
            countFakeRetestMA10 = 0;
            markerRetestMA10 = [];
            markerApproachAndReboundMA10 = [];
        } 

        if ((isBodyCrossedUp(prev, cur, next, prev10, curr10, next10) || isBodyCrossedDown(prev, cur, next, prev10, curr10, next10)) && cur.high < curr30) {
            previousID = currentID;
            currentID = "U9016";
            scenariosID.push({time: dataKlines[i].time, id: "U9016"}); 
            countFakeRetestMA10 = 0;
            markerRetestMA10 = [];
            markerApproachAndReboundMA10 = [];
        } 

        // --- Перевірка для MA10 ---

        // 1. Рітест підтримки MA10 (Відскок ВГОРУ)
        // ФІКС: ціна над лінією = "зверху з торканням" = U9020 (було U9019)
        if (isRetestDownToUp(prev, cur, next, prev10, curr10, next10)) {
            previousID = currentID;
            currentID = "U9020";
            scenariosID.push({time: dataKlines[i].time, id: "U9020"}); 
            // countFakeRetestMA10 = 0;
            markerRetestMA10.push({ time: cur.time, position: "belowBar", color: "#aaaaaa", shape: "arrowUp", text: "R10", size: 2});
        }

        // 2. Рітест опору MA10 (Відскок ВНИЗ)
        // ФІКС: ціна під лінією = "знизу з торканням" = U9019 (було U9020)
        if (isRetestUpToDown(prev, cur, next, prev10, curr10, next10)) {
            previousID = currentID;
            currentID = "U9019";
            scenariosID.push({time: dataKlines[i].time, id: "U9019"}); 
            // countFakeRetestMA10 = 0;
            markerRetestMA10.push({ time: cur.time, position: "aboveBar", color: "#aaaaaa", shape: "arrowDown", text: "R10", size: 2});
        }

        // --- Перевірка для MA30 ---

        // 1. Рітест підтримки MA30 (Відскок ВГОРУ)
        // ФІКС: ціна над лінією = "зверху з торканням" = U9022 (було U9021)
        if (isRetestDownToUp(prev, cur, next, prev30, curr30, next30)) {
            previousID = currentID;
            currentID = "U9022";
            scenariosID.push({time: dataKlines[i].time, id: "U9022"}); 
            // countFakeRetestMA30 = 0;
            markerRetestMA30.push({ time: cur.time, position: "belowBar", color: "#aaaaaa", shape: "arrowUp", text: "R30", size: 2});
        }

        // 2. Рітест опору MA30 (Відскок ВНИЗ)
        // ФІКС: ціна під лінією = "знизу з торканням" = U9021 (було U9022)
        if (isRetestUpToDown(prev, cur, next, prev30, curr30, next30)) {
            previousID = currentID;
            currentID = "U9021";
            scenariosID.push({time: dataKlines[i].time, id: "U9021"});
            // countFakeRetestMA30 = 0;
            markerRetestMA30.push({ time: cur.time, position: "aboveBar", color: "#aaaaaa", shape: "arrowDown", text: "R30", size: 2});
        }

        const gapPrev = Math.abs(prev10 - prev30);
        const gapCurr = Math.abs(curr10 - curr30);
        const gapNext = (next10 !== null && next30 !== null) ? Math.abs(next10 - next30) : null;

        // 31. U9031: Відскок зверху (MA10 над MA30, у точці curr геп був найменшим і на next пішов у розширення)
        if (gapNext !== null && curr10 > curr30 && prev10 > prev30 && next10 > next30 && gapCurr < gapPrev && gapCurr < gapNext) {
            previousID = currentID;
            currentID = "U9031";
            scenariosID.push({ time: dataKlines[i].time, id: "U9031" });
        } 
        // 32. U9032: Відскок знизу (MA10 під MA30, у точці curr геп був найменшим і на next пішов у розширення)
        else if (gapNext !== null && curr10 < curr30 && prev10 < prev30 && next10 < next30 && gapCurr < gapPrev && gapCurr < gapNext) {
            previousID = currentID;
            currentID = "U9032";
            scenariosID.push({ time: dataKlines[i].time, id: "U9032" });
        } 
        // 29. U9029: Зближення зверху (MA10 над MA30, відстань між ними зменшується)
        else if (curr10 > curr30 && prev10 > prev30 && gapCurr < gapPrev) {
            previousID = currentID;
            currentID = "U9029";
            scenariosID.push({ time: dataKlines[i].time, id: "U9029" });
        } 
        // 30. U9030: Зближення знизу (MA10 під MA30, відстань між ними зменшується)
        else if (curr10 < curr30 && prev10 < prev30 && gapCurr < gapPrev) {
            previousID = currentID;
            currentID = "U9030";
            scenariosID.push({ time: dataKlines[i].time, id: "U9030" });
        }

    }

    if (countFakeRetestMA10 && countFakeRetestMA30) {
        analyzeData.additional.countFakeRetest.situationText = `Рітест M10-${countFakeRetestMA10} M30-${countFakeRetestMA30}`;
    } else if (countFakeRetestMA10) {
        analyzeData.additional.countFakeRetest.situationText = `Рітест M10 - ${countFakeRetestMA10}`;
    } else if (countFakeRetestMA30) {
        analyzeData.additional.countFakeRetest.situationText = `Рітест M30 - ${countFakeRetestMA30}`;
    } else {
        analyzeData.additional.countFakeRetest.situationText = "";
    }

    analyzeData.main.previousID = previousID;
    analyzeData.main.currentID = currentID;
    analyzeData.main.scenariosID = scenariosID;

    const { latest, previous } = getLatestAndPreviousScenarios(scenariosID);

    analyzeData.main.previousIDs = previous;
    analyzeData.main.currentIDs = latest;

    const curr10 = dataMA10[dataMA10.length - 1].value;
    const curr30 = dataMA30[dataMA30.length - 1].value;

    const prev10 = dataMA10[dataMA10.length - 2].value;
    const prev30 = dataMA30[dataMA30.length - 2].value;

    if (Math.abs(prev10 - prev30) < Math.abs(curr10 - curr30)) {
        
        if(dataMA10[dataMA10.length - 1].value > dataMA10[dataMA10.length - 2].value) {
            analyzeData.additional.approachAndRemoval.currentID = "B5001";
        } else {
            analyzeData.additional.approachAndRemoval.currentID = "B5002";
        }
    }

    if (Math.abs(prev10 - prev30) > Math.abs(curr10 - curr30)) {
        
        const isMA10Rising = dataMA10[dataMA10.length - 1].value > dataMA10[dataMA10.length - 2].value;
        const isMA10AboveMA30 = curr10 > curr30;

        if (!isMA10AboveMA30 && isMA10Rising) {
            analyzeData.additional.approachAndRemoval.currentID = "B5003";
            // B5003: Зближення знизу, росте (МА10 під МА30, МА10 росте)
        } else if (isMA10AboveMA30 && isMA10Rising) {
            analyzeData.additional.approachAndRemoval.currentID = "B5004";
            // B5004: Зближення зверху, росте (МА10 над МА30, МА10 росте)
        } else if (isMA10AboveMA30 && !isMA10Rising) {
            analyzeData.additional.approachAndRemoval.currentID = "B5005";
            // B5005: Зближення зверху, падає (МА10 над МА30, МА10 падає)
        } else if (!isMA10AboveMA30 && !isMA10Rising) {
            analyzeData.additional.approachAndRemoval.currentID = "B5006";
            // B5006: Зближення знизу, падає (МА10 під МА30, МА10 падає)
        }
    }

    if (dataMA10[dataMA10.length - 1].value > dataMA10[dataMA10.length - 2].value) {
        analyzeData.additional.m10Trend.currentID = "B5007";
        analyzeData.additional.m10Trend.valueX = calculateSlopeAngle(dataMA10[dataMA10.length - 2].value, dataMA10[dataMA10.length - 1].value);
    } else {
        analyzeData.additional.m10Trend.currentID = "B5008";
        analyzeData.additional.m10Trend.valueX = calculateSlopeAngle(dataMA10[dataMA10.length - 2].value, dataMA10[dataMA10.length - 1].value);
    }

    if (dataMA30[dataMA30.length - 1].value > dataMA30[dataMA30.length - 2].value) {
        analyzeData.additional.m30Trend.currentID = "B5009";
        analyzeData.additional.m30Trend.valueX = calculateSlopeAngle(dataMA30[dataMA30.length - 2].value, dataMA30[dataMA30.length - 1].value);
    } else {
        analyzeData.additional.m30Trend.currentID = "B5010";
        analyzeData.additional.m30Trend.valueX = calculateSlopeAngle(dataMA30[dataMA30.length - 2].value, dataMA30[dataMA30.length - 1].value);
    }

    if (dataBucketMA10.length < 2) {
        analyzeData.additional.m10TrendBacket.currentID = "B5015";
    } else if (dataBucketMA10[dataBucketMA10.length - 1].value > dataBucketMA10[dataBucketMA10.length - 2].value) {
        analyzeData.additional.m10TrendBacket.currentID = "B5011";
    } else {
        analyzeData.additional.m10TrendBacket.currentID = "B5012";
    }

    if (dataBucketMA30.length < 2) {
        analyzeData.additional.m30TrendBacket.currentID = "B5016";
    } else if (dataBucketMA30[dataBucketMA30.length - 1].value > dataBucketMA30[dataBucketMA30.length - 2].value) {
        analyzeData.additional.m30TrendBacket.currentID = "B5013";
    } else {
        analyzeData.additional.m30TrendBacket.currentID = "B5014";
    } 

    const lastPrev = dataKlines[dataKlines.length - 2];
    const lastCur = dataKlines[dataKlines.length - 1];
    const lastMA30 = dataMA30[dataMA30.length - 1].value;
    const prevMA30 = dataMA30[dataMA30.length - 2].value;

    // 1. Перевіряємо, що минула свічка НЕ торкалася лінії (була строго вище або строго нижче)
    const prevWasStrictlyAbove = lastPrev.low > prevMA30;
    const prevWasStrictlyBelow = lastPrev.high < prevMA30;

    // 2. Перевіряємо, чи поточна свічка торкається лінії зараз
    const isTouchingNow = lastCur.low <= lastMA30 && lastCur.high >= lastMA30;

    if (isTouchingNow && (prevWasStrictlyAbove || prevWasStrictlyBelow)) {
        // Оновлюємо тільки текст ситуації, не чіпаючи сценарії очікуваного руху, якщо вони не потрібні
        analyzeData.additional.touching.currentID = prevWasStrictlyAbove ? "B5017" : "B5018"; 
    } else {
        analyzeData.additional.touching.currentID = "B1000"; 
    }
    
    return [...markerAllInOnePoint, ...markerRetestMA10, ...markerRetestMA30, ...markerApproachAndReboundMA10, ...markerApproachAndReboundMA30];
}

// ═════════════ ПРОБІЙ ТІЛА: варіанти для A/B тесту ═════════════
// Режим перемикається в ОДНОМУ місці: setBodyCrossMode("legacy" | "close" | "cross" | "strict").
// Усі модулі, що імпортують isBodyCrossedUp / isBodyCrossedDown, підхоплюють його автоматично.
//
//   legacy — як було: лінія в тілі свічки + ріст лоу/хаїв (тренд)
//   close  — legacy + свічка ЗАКРИЛАСЬ за лінією (напрям визначається закриттям)
//   cross  — close + попередня свічка закрилась по ІНШИЙ бік лінії (справжній перетин, а не "вже була тут")
//   strict — cross + наступна свічка теж закрилась за лінією (пробій утримався)
//
// Кожен наступний режим — підмножина попереднього: відсікає сигнали, нічого не додає.
// Час сигналу не змінюється: усі варіанти підтверджуються свічкою next (вхід +1 свічка).
// mPrev / mCurr / mNext — значення лінії на prev / cur / next
// (для горизонтальних рівнів у функцію передають те саме значення тричі).
const BODY_CROSS_MODES = ["legacy", "close", "cross", "strict"];
let bodyCrossMode = "legacy";

export const setBodyCrossMode = (mode) => {
    if (!BODY_CROSS_MODES.includes(mode)) throw new Error(`Невідомий режим пробою тіла: ${mode}`);
    bodyCrossMode = mode;
};
export const getBodyCrossMode = () => bodyCrossMode;

const bodyContains = (cur, m) => m >= Math.min(cur.open, cur.close) && m <= Math.max(cur.open, cur.close);
// Трендова фільтрація: ростуть лоу АБО хаї (вгору) / падають лоу АБО хаї (вниз) — як у старій версії
const trendUp = (prev, cur, next) => (cur.low > prev.low && next.low > cur.low) || (cur.high > prev.high && next.high > cur.high);
const trendDown = (prev, cur, next) => (cur.low < prev.low && next.low < cur.low) || (cur.high < prev.high && next.high < cur.high);

// ── Варіанти: пробій тіла ЗНИЗУ ВГОРУ ──
export const isBodyCrossedUpLegacy = (prev, cur, next, mPrev, mCurr, mNext) => {
    if (!prev || !next || !mNext) return false;   // (!prev додано, щоб не падати на початку даних)
    return bodyContains(cur, mCurr) && trendUp(prev, cur, next);
};
export const isBodyCrossedUpClose = (prev, cur, next, mPrev, mCurr, mNext) =>
    isBodyCrossedUpLegacy(prev, cur, next, mPrev, mCurr, mNext) && cur.close > mCurr;
export const isBodyCrossedUpCross = (prev, cur, next, mPrev, mCurr, mNext) =>
    isBodyCrossedUpClose(prev, cur, next, mPrev, mCurr, mNext) && mPrev != null && prev.close < mPrev;
export const isBodyCrossedUpStrict = (prev, cur, next, mPrev, mCurr, mNext) =>
    isBodyCrossedUpCross(prev, cur, next, mPrev, mCurr, mNext) && next.close > mNext;

// ── Варіанти: пробій тіла ЗВЕРХУ ВНИЗ ──
export const isBodyCrossedDownLegacy = (prev, cur, next, mPrev, mCurr, mNext) => {
    if (!prev || !next || !mNext) return false;
    return bodyContains(cur, mCurr) && trendDown(prev, cur, next);
};
export const isBodyCrossedDownClose = (prev, cur, next, mPrev, mCurr, mNext) =>
    isBodyCrossedDownLegacy(prev, cur, next, mPrev, mCurr, mNext) && cur.close < mCurr;
export const isBodyCrossedDownCross = (prev, cur, next, mPrev, mCurr, mNext) =>
    isBodyCrossedDownClose(prev, cur, next, mPrev, mCurr, mNext) && mPrev != null && prev.close > mPrev;
export const isBodyCrossedDownStrict = (prev, cur, next, mPrev, mCurr, mNext) =>
    isBodyCrossedDownCross(prev, cur, next, mPrev, mCurr, mNext) && next.close < mNext;

const BODY_CROSS_UP = { legacy: isBodyCrossedUpLegacy, close: isBodyCrossedUpClose, cross: isBodyCrossedUpCross, strict: isBodyCrossedUpStrict };
const BODY_CROSS_DOWN = { legacy: isBodyCrossedDownLegacy, close: isBodyCrossedDownClose, cross: isBodyCrossedDownCross, strict: isBodyCrossedDownStrict };

// Ці дві функції імпортують усі модулі: вони викликають варіант за поточним режимом
export const isBodyCrossedUp = (prev, cur, next, mPrev, mCurr, mNext) =>
    BODY_CROSS_UP[bodyCrossMode](prev, cur, next, mPrev, mCurr, mNext);
export const isBodyCrossedDown = (prev, cur, next, mPrev, mCurr, mNext) =>
    BODY_CROSS_DOWN[bodyCrossMode](prev, cur, next, mPrev, mCurr, mNext);

/**
 * Рітест підтримки (Відскок вгору)
 * prev був вище лінії, cur торкнувся фітилем, next має low вище лінії
 */
export const isRetestDownToUp = (prev, cur, next, mPrev, mCurr, mNext) => {
    if (!prev || !next) return false;
    const bodyMin = Math.min(cur.open, cur.close);

    return (
        prev.low > mPrev &&              // Минула свічка була чисто над лінією
        mCurr < bodyMin && mCurr >= cur.low && // Поточний нижній фітиль торкається MA
        next.low > mNext                 // Наступна свічка відштовхнулася (low вище лінії)
    );
};

/**
 * Рітест опору (Відскок вниз)
 * prev був нижче лінії, cur торкнувся фітилем, next має high нижче лінії
 */
export const isRetestUpToDown = (prev, cur, next, mPrev, mCurr, mNext) => {
    if (!prev || !next) return false;
    const bodyMax = Math.max(cur.open, cur.close);

    return (
        prev.high < mPrev &&             // Минула свічка була чисто під лінією
        mCurr > bodyMax && mCurr <= cur.high && // Поточний верхній фітиль торкається MA
        next.high < mNext                // Наступна свічка відштовхнулася (high нижче лінії)
    );
};

export const isRetestBounce = (prev, cur, next, mPrev, mCurr, mNext) => {
    if (!next || !mNext) return false;

    // Рахуємо абсолютну відстань (дистанцію) від кожної свічки до її MA
    // Використовуємо Math.min(abs(high-ma), abs(low-ma)) або close, 
    // але для точності візьмемо відстань від найближчої точки свічки до лінії.
  
    const getDist = (candle, ma) => {
        if (candle.low > ma) return candle.low - ma; // Над лінією
        if (candle.high < ma) return ma - candle.high; // Під лінією
        return 0; // Лінія всередині свічки
    };

    const distPrev = getDist(prev, mPrev);
    const distCur = getDist(cur, mCurr);
    const distNext = getDist(next, mNext);

    // Твоя формула: якщо середня відстань сусідів більша за поточну, 
    // значить поточна свічка — це "пік" наближення (мінімальна дистанція)
    const isApproximation = (distPrev + distNext) / 2 > distCur;

    // Додаткова умова: поточна свічка не має пробивати лінію тілом (це ж рітест)
    const curBodyMin = Math.min(cur.open, cur.close);
    const curBodyMax = Math.max(cur.open, cur.close);
    const curBodySafe = mCurr < curBodyMin || mCurr > curBodyMax;

    // Додаткова умова: поточна свічка не має пробивати лінію тілом (це ж рітест)
    const nextBodyMin = Math.min(next.open, next.close);
    const nextBodyMax = Math.max(next.open, next.close);
    const nextBodySafe = mNext < nextBodyMin || mNext > nextBodyMax;

    const middleOfCur = (cur.high + cur.low) / 2;
    let isBrokenByImpulse = null;

    if (cur.low > mCurr) { 
        // --- ЛОГІКА ЛОНГ (Рітест підтримки) ---
        isBrokenByImpulse = next.high < middleOfCur;
    } 
    else if (cur.high < mCurr) { 
        // --- ЛОГІКА ШОРТ (Рітест опору) ---
        isBrokenByImpulse = next.low > middleOfCur;
    }

    return isApproximation && curBodySafe && nextBodySafe && distCur < (distPrev * 0.8) && !isBrokenByImpulse && isBrokenByImpulse !== null; // 0.8 
    // (Додав distCur < distPrev * 0.8 щоб відсікти паралельний рух)
};

// ФЛЕТ: 5 останніх свічок, що ЗАКІНЧУЮТЬСЯ на endIndex (endIndex-4 ... endIndex). Тільки минуле.
const checkFlatRange = (endIndex, dataKlines, dataMA10, dataMA30, offsets, threshold = 3) => {
    const { ma10Offset, ma30Offset } = offsets;
    let ma10Touches = 0;
    let ma30Touches = 0;

    for (let k = 0; k < 5; k++) {
        const checkIdx = endIndex - k;
        if (checkIdx < 0) break;

        const candle = dataKlines[checkIdx];
        // ФІКС зсуву: dataMA[m] відповідає свічці m + (offset - 1), тому для свічки checkIdx беремо checkIdx - offset + 1
        // (було checkIdx - offset, тобто MA попередньої свічки)
        const m10 = dataMA10[checkIdx - ma10Offset + 1]?.value;
        const m30 = dataMA30[checkIdx - ma30Offset + 1]?.value;

        if (!m10 || !m30) continue;

        // Перевірка, чи лінія MA10 в межах свічки (від low до high)
        if (m10 >= candle.low && m10 <= candle.high) {
            ma10Touches++;
        }

        // Перевірка для MA30
        if (m30 >= candle.low && m30 <= candle.high) {
            ma30Touches++;
        }
    }

    return {
        isFlat: ma10Touches >= threshold && ma30Touches >= threshold,
        ma10Touches,
        ma30Touches
    };
};