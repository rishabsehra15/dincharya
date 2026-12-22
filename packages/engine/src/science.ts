/**
 * Every method the portal uses, with its sources. The UI shows these under "How this is made".
 * Each finding was read on the source itself on 2026-12-22: the PubMed abstract, or the full text where
 * the abstract does not give the number. A finding from a cohort is an association, and says so.
 * Two are read at second hand: the effort limits of Garber 2011 come from the table in Schumann 2025,
 * and the BMI lines of NICE 2025 from the NHS page on obesity, which uses them.
 */

import { PROVISIONAL_RATE, RATE_MIN_WEIGH_INS, RATE_WINDOW_DAYS, SCAN_MDC, TREND_GAP_DAYS } from "./body.ts";
import {
  BREATHING_MIN_NIGHTS,
  HRV_MEAN_MIN_NIGHTS,
  HRV_MIN_NIGHTS,
  PROVISIONAL_NIGHTS,
  RHR_HIGH_BPM,
  RHR_MIN_NIGHTS,
  TEMP_MIN_NIGHTS,
} from "./headroom.ts";
import { VO2_LIMITS } from "./longterm.ts";
import { PAPERS, type Paper } from "./papers.ts";
import { PATTERN_MIN_DAYS, PATTERN_Q_MAX } from "./patterns.ts";
import {
  HR_AGREE_BPM,
  LOAD_LEVEL_SHARE,
  LOAD_LOOKBACK_DAYS,
  PLAN_SESSION_MIN,
  VIGOROUS_AGREE_MIN,
} from "./training.ts";
import { ABOVE_BPM, STRETCH_MIN, TRACE_BUCKET, USUAL_DAYS, USUAL_MIN_DAYS } from "./views/trace.ts";

/** A paper, and what it found that bears on the number it is listed under. */
export interface Source extends Paper {
  finding: string;
}

/** How well the use Dincharya makes of a number is supported, and why, in one sentence. */
export interface Evidence {
  grade: "strong" | "moderate" | "early" | "design choice";
  why: string;
}

export interface Method {
  id: string;
  name: string;
  what: string;
  how: string[];
  evidence: Evidence;
  /** The strongest and most relevant study comes first. */
  sources: Source[];
  limits: string[];
}

function from(id: string, finding: string): Source {
  const paper = PAPERS[id];
  if (!paper) throw new Error(`unknown paper ${id}`);
  return { ...paper, finding };
}

const CYCLE =
  "The menstrual cycle is not modelled. In its second half resting heart rate is about 3 bpm higher, HRV about 14% lower and breathing about 0.6 a minute faster, so nights outside your range can be the cycle and nothing else.";

const NEW_TRACKER =
  "Trackers of one make share your range. When you change to another one, the first weeks can read high or low until the range has followed.";

export const METHODS: Record<string, Method> = {
  headroom: {
    id: "headroom",
    name: "Headroom",
    what: "A 0-100 summary of how far today's recovery signals sit from your own normal.",
    how: [
      "Three parts, each scored 0-100: HRV (weight 40), sleeping heart rate (35), last night's sleep against your need (25).",
      "HRV: the 7-night mean of ln RMSSD against your 28-night mean. Inside +/- 0.5 SD scores 100; 1 SD below scores 70, 1.5 SD below 45, 2 SD below 25, 3 SD below 0. A mean above the range costs less: 1 SD above scores 90, 2 SD 70, 3 SD or more 50.",
      "Sleeping heart rate: tonight against your 28-night median. Up to +1 bpm scores 100; +3 scores 65; +4 scores 45; +6 scores 20; +8 or more scores 0. Lower than usual is not penalised.",
      "Sleep: time asleep divided by your need. 100% scores 100, 90% scores 85, 80% scores 65, 70% scores 45, 60% scores 25. When you are more than 4 hours short over 14 days, 3 points come off for each further hour, up to 15.",
      "A night that left no reading at all (no sleep record, no sleeping heart rate, no HRV value) gets no score: the 7-night HRV mean alone says nothing about that night. Missing parts are left out and the weights rescale; the page says how many of the three were counted. Breathing rate above its range takes 10 points off; a strain alert caps the score at 35.",
      `A heart part counts once its range has its nights: ${RHR_MIN_NIGHTS} earlier nights for sleeping heart rate, ${HRV_MIN_NIGHTS} for HRV. Until then the page gives the nights there are of the nights needed.`,
      "The verdict comes from flags: HRV below its range means an easy day, as in HRV-guided training studies; two or more flags mean an easy day; one flag means train but keep it controlled. The flags are HRV outside its range, sleeping heart rate 3 bpm or more above normal, a night under 85% of your need, and breathing rate above its range.",
      `While your sleeping heart rate range rests on fewer than ${PROVISIONAL_NIGHTS} nights the score is provisional: it is shown smaller and marked, it gives no verdict, and the action is the plan for the day only. On a later night that left no sleeping heart rate the score is made from the other signals, and the page names those that count. A score that only lacks HRV is not provisional.`,
    ],
    evidence: {
      grade: "early",
      why: "Trials of training guided by HRV are small and found little gain in performance on average, and no study has tested this score or its weights.",
    },
    sources: [
      from(
        "manresa-rocamora-2021",
        "Training guided by HRV improved endurance slightly more than a fixed plan (effect 0.20), but the difference could be chance (95% interval -0.09 to 0.48).",
      ),
      from(
        "nuuttila-2022",
        "Runners whose load followed night HRV, how they felt and running heart rate cut 6.2% from their 10 km time; a fixed plan cut 2.9%.",
      ),
      from(
        "javaloyes-2019",
        "Cyclists guided by HRV rode a 40-minute test 7.3% better after 8 weeks; the difference from a fixed plan was not statistically significant.",
      ),
      from(
        "figueiredo-2022",
        "Runners guided by a stress questionnaire cut 12.8% from their 5 km time, against 8.3% when guided by HRV and 6.0% on a fixed plan.",
      ),
      from(
        "alavi-2022",
        "The COVID-19 alert system took a night heart rate 3 bpm above a person's median as a warning, and 4 bpm on two nights as an alert.",
      ),
      from(
        "altini-2021",
        "Within one person, sickness went with a 6% higher heart rate and 10% lower HRV, and heavy drinking with 6% higher and 12% lower.",
      ),
      from(
        "doherty-2025",
        "Of 14 readiness and recovery scores from 10 makers, none had published its formula and few had published tests.",
      ),
      from(
        "doherty-2026",
        "Google's Daily Readiness did not improve the prediction of how people felt that day beyond the signals it is made from.",
      ),
    ],
    limits: [
      "Dincharya's score has not been tested against health, performance or how people feel. The weights are a design choice, published here in full.",
      "HRV-guided training helped performance little on average, so read the verdict as a hint. How you feel counts too: in one small trial a questionnaire about stress guided runners better than HRV did.",
      CYCLE,
      "Dincharya is not a medical device. It does not diagnose, and it does not replace a doctor. If you feel unwell, see a doctor whatever the numbers say.",
    ],
  },
  hrv: {
    id: "hrv",
    name: "Heart-rate variability",
    what: "How much the time between heartbeats varies in sleep (RMSSD, in ms), measured by the tracker and read only against your own history.",
    how: [
      "Nightly RMSSD from a Fitbit or Google tracker. Other devices can record another measure (SDNN), so theirs is not used: the score then rests on the other two signals.",
      `Natural log of each night, then a 7-night mean (needs ${HRV_MEAN_MIN_NIGHTS} nights).`,
      `Your range: 28-night mean +/- 0.5 SD of ln RMSSD, from the nights before the night that is judged (needs ${HRV_MIN_NIGHTS}).`,
    ],
    evidence: {
      grade: "moderate",
      why: "Small studies in athletes support a weekly mean over a single night; the width of the range is a convention that trials used.",
    },
    sources: [
      from(
        "nuuttila-2024",
        "In two weeks of hard training, the change in HRV early in the night went with the change in running time (r = -0.50).",
      ),
      from(
        "plews-2013",
        "A change in the weekly mean went with a change in 10 km time (r = -0.76); a single day's change did not (r = -0.17).",
      ),
      from("plews-2014", "Three readings a week, on any days, were enough to stand for the weekly mean."),
      from(
        "manresa-rocamora-2021",
        "HRV itself rose more with HRV-guided training than with a fixed plan (effect 0.50); fitness and performance did not clearly differ.",
      ),
      from(
        "buchheit-2014",
        "From one day to the next, ln RMSSD varies by about 10 to 20% in athletes, so one reading says little.",
      ),
      from(
        "hermans-2024",
        "A Fitbit's night RMSSD agreed moderately with a chest strap in healthy adults (0.69 on a scale to 1) and read too low.",
      ),
      from(
        "dial-2025",
        "Night HRV from rings, bands and watches was 6 to 16% off an ECG on average. No Fitbit was tested.",
      ),
      from(
        "natarajan-2020",
        "Fitbit computed RMSSD from 5-minute windows over a day; it fell with age and changed strongly with the time of day.",
      ),
      from(
        "pietila-2018",
        "Early in sleep, RMSSD was 2 ms lower after a little alcohol, 6 ms after a moderate and 13 ms after a high amount.",
      ),
      from(
        "schmalenberger-2019",
        "Across 37 studies, heart-rate variability was lower in the second half of the menstrual cycle than in the first.",
      ),
    ],
    limits: [
      "The absolute value differs between devices; only the change against your own range means anything.",
      NEW_TRACKER,
      "Most of these studies read HRV in the morning, in trained people. A night reading can react differently to the same training.",
      "The menstrual cycle is not modelled. HRV is about 14% lower in its second half, which can be more than the width of the range.",
    ],
  },
  dayTrace: {
    id: "dayTrace",
    name: "Your day",
    what: "Your heart rate through the day against your own usual range at the same time of day.",
    how: [
      `The line is the median heart rate of each ${TRACE_BUCKET} minutes, from the raw heart-rate stream.`,
      `The green range is the middle 80% of your own readings at that time of day over the ${USUAL_DAYS} days before, for each quarter of an hour with the quarters beside it. It needs ${USUAL_MIN_DAYS} days with a reading at that time.`,
      `Orange marks heart rate ${ABOVE_BPM} bpm or more above that range for ten minutes or more, while you were neither training nor walking briskly; the line above the chart names the longest such stretch from ${STRETCH_MIN} minutes on. One such stretch is common: coffee, a meal, heat or stress all do it.`,
      "The band under the line says what you were doing: asleep and training come from the tracker, brisk walking is 100 steps a minute or more, and still is time with a heart-rate reading and no steps.",
    ],
    evidence: {
      grade: "design choice",
      why: `Studies support a comparison with your own past, but none has tested this range by the hour or the ${ABOVE_BPM} bpm line.`,
    },
    sources: [
      from(
        "quer-2020",
        "Resting heart rate differs by up to 70 bpm between people but varies by about 3 bpm within one, so your own past is the better ruler.",
      ),
      from(
        "chevance-2022",
        "Across 52 studies a Fitbit read 3 bpm low on average, but one comparison could be 24 bpm low or 18 bpm high.",
      ),
      from(
        "nissen-2022",
        "Second by second at rest, a Fitbit Charge 4 was 6 to 8 bpm off an ECG on average; squats took that to 16 bpm.",
      ),
    ],
    limits: [
      "A range by the hour describes your habits, not your health: it is there to show what was unusual, not what was wrong.",
      "A wrist sensor can lose the pulse in hard exercise and lag behind fast changes. Even at rest it can be a few bpm off, so a short stretch just above the range can be the sensor.",
    ],
  },
  sleepingHr: {
    id: "sleepingHr",
    name: "Sleeping heart rate",
    what: "Your mean heart rate across the main sleep, computed from the raw heart-rate stream.",
    how: [
      "Per-minute medians of the raw samples, then the mean over the main sleep (needs 12 minutes with data).",
      "Also the lowest 30-minute and lowest 2-hour means, which are what zone maths uses as resting heart rate.",
      `Your normal is the median of the previous 28 nights (needs ${RHR_MIN_NIGHTS}). The range on the chart is ${RHR_HIGH_BPM} bpm to each side of it: a night counts as above your range from ${RHR_HIGH_BPM} bpm over your normal, so a dot at or over the top of the range is a night that is called above it.`,
      "The ring (or dashed line) on the chart is your tracker's own daily resting heart rate. It is a different measure, made by the tracker's own rules, and is shown beside the sleeping value for comparison.",
    ],
    evidence: {
      grade: "moderate",
      why: "A very large cohort shows that a person's own normal is steady, and trackers measure it well at night; the 3 bpm line comes from one study.",
    },
    sources: [
      from(
        "quer-2020",
        "Resting heart rate varies by about 3 bpm around a person's own mean; 1 person in 5 had a week that moved by 10 bpm or more.",
      ),
      from(
        "hermans-2024",
        "A Fitbit's daily resting heart rate agreed well with a chest strap (0.79 on a scale to 1), and read a little high in healthy adults.",
      ),
      from(
        "dial-2025",
        "Night resting heart rate from rings and bands was 1.7 to 3.0% off an ECG, closer than HRV. No Fitbit was tested.",
      ),
      from(
        "alavi-2022",
        "People's night heart rate typically moved by only 3 bpm over three months, so the authors took 3 bpm as the warning line.",
      ),
      from(
        "heneghan-2026",
        "Resting heart rate was about 3 bpm higher in the second half of a natural menstrual cycle than in the first.",
      ),
      from(
        "pietila-2018",
        "In the first hours of sleep, heart rate was 1.4 bpm higher after a little alcohol, 4.0 after a moderate and 8.7 after a high amount.",
      ),
      from(
        "leota-2025",
        "Very hard exercise that ended 2 hours before sleep went with a night heart rate 3.9 bpm higher than light exercise at that time.",
      ),
      from(
        "o-connor-2025",
        "Older adults had a higher night heart rate when the bedroom was above 24 C than when it was cooler.",
      ),
      from(
        "schumann-2025",
        "A European expert group recommends the lowest 2-hour rolling mean in sleep as night heart rate.",
      ),
    ],
    limits: [
      "Alcohol, illness, hard exercise in the evening and a hot bedroom all go with a higher value, and travel can too; the number says that something changed, not what.",
      CYCLE,
    ],
  },
  strainAlert: {
    id: "strainAlert",
    name: "Strain alert",
    what: "A flag when sleeping heart rate stays well above normal, as it can before an illness or after heavy strain.",
    how: [
      "Alert when sleeping heart rate is 4 bpm or more above your 28-night median on two nights in a row.",
      "Supported by a breathing rate above its range on the same night.",
    ],
    evidence: {
      grade: "early",
      why: "One prospective study in COVID-19 used this rule; Dincharya's own version of it has not been tested, in COVID-19 or in anything else.",
    },
    sources: [
      from(
        "alavi-2022",
        "The rule gave an alert at or before symptoms in 80% of COVID-19 cases, and a false alert on about 1 healthy day in 8.",
      ),
      from(
        "singh-2024",
        "Over all wearables, COVID-19 was found with a sensitivity of 79.5% and a specificity of 76.8%: about 1 in 4 healthy results was a false alarm.",
      ),
      from(
        "natarajan-2021",
        "Breathing was 3 a minute or more above normal in 36% of people with COVID-19 symptoms, against 4% three weeks earlier.",
      ),
      from(
        "heneghan-2026",
        "Resting heart rate was about 3 bpm higher in the second half of a natural menstrual cycle, close to the 4 bpm of this alert.",
      ),
    ],
    limits: [
      "Not a diagnosis. Dincharya's rule follows that study but has not been tested itself. Expect false alarms after hard training, alcohol or travel, and missed illnesses.",
      CYCLE,
    ],
  },
  sleepNeed: {
    id: "sleepNeed",
    name: "Sleep need",
    what: "How much sleep you are aiming for each night. The default is 8 hours; you set your own in Settings.",
    how: [
      "Asleep time from the main sleep plus naps, against the need.",
      "Hours short over 14 days: the sum of each night's shortfall.",
    ],
    evidence: {
      grade: "strong",
      why: "Two expert panels and large cohorts support 7 hours or more for adults; the default of 8 is Dincharya's choice.",
    },
    sources: [
      from(
        "watson-2015",
        "US sleep societies agree that adults should sleep 7 hours or more a night on a regular basis.",
      ),
      from(
        "yin-2017",
        "The risk of death was lowest at about 7 hours, 6% higher for each hour less and 13% higher for each hour more.",
      ),
      from(
        "hirshkowitz-2015",
        "The National Sleep Foundation recommends 7 to 9 hours for adults and 7 to 8 for older adults.",
      ),
      from(
        "saint-maurice-2024",
        "With sleep measured by a wrist sensor, 5 hours a night went with a 29% higher risk of death than 7 hours.",
      ),
      from(
        "van-dongen-2003",
        "Attention got worse day after day on 6 hours in bed a night; lapses grew with each hour awake beyond about 16 a day.",
      ),
      from(
        "kitamura-2016",
        "Young men who were one hour short of their own best sleep took four long nights to recover from it.",
      ),
      from("lauderdale-2008", "People said they slept 6.8 hours; a wrist sensor measured 6.0."),
      from(
        "schyvens-2025",
        "Total sleep from two Fitbits was right on average, but about half an hour off a sleep laboratory on a single night.",
      ),
    ],
    limits: [
      "The default need of 8 hours is above the 7 hours that the guidelines set as the least. To be a little short of it is not by itself a risk to health.",
      "Most long studies asked people how long they slept, and people say more than a sensor measures. Seven hours in those studies is not the same as seven hours on a tracker.",
      "Recovery is slower than loss, so the 14-day figure is not a balance you can repay hour for hour.",
    ],
  },
  sri: {
    id: "sri",
    name: "Sleep regularity",
    what: "The Sleep Regularity Index: how likely you are in the same state (asleep or awake) at the same minute 24 hours apart.",
    how: [
      "A minute-by-minute asleep or awake vector from your sleep sessions, naps included, in local time.",
      "SRI = 200 x (share of matching minute pairs 24 h apart - 0.5); 100 is perfectly regular. Needs 5 days.",
    ],
    evidence: {
      grade: "moderate",
      why: "Large cohorts agree that regular sleepers have a lower risk of death, but this is an association: none of the studies tested a change.",
    },
    sources: [
      from(
        "windred-2024",
        "The most regular four fifths had a 20 to 48% lower risk of death than the least regular fifth; the median index was 81.",
      ),
      from(
        "cribb-2023",
        "In the same UK study with other software the median was 60; people at 41 had a 53% higher risk of death than that median.",
      ),
      from(
        "kalkanis-2025",
        "In the five cohorts with the least bias, the least regular sleepers had a 20 to 88% higher risk of death, whatever their sleep length.",
      ),
      from(
        "phillips-2017",
        "Defines the index. Students with regular sleep had better marks and an earlier body clock.",
      ),
      from(
        "fischer-2021",
        "In simulations the index measured change from one day to the next; it also reacted to naps and to waking at night.",
      ),
    ],
    limits: [
      "The index depends on the software that finds sleep: the same UK study gave a median of 81 with one method and 60 with another. A place among other people is therefore only a rough guide; follow your own change.",
      "It is computed from tracker sessions, not from raw movement, and the people in these studies were 62 on average.",
    ],
  },
  sleepTiming: {
    id: "sleepTiming",
    name: "Sleep timing",
    what: "Bedtime, wake time, and how much they vary.",
    how: [
      "Standard deviation of bedtime and wake time over 14 nights.",
      "Social jetlag: the gap between the midpoint of sleep on free days and on workdays.",
    ],
    evidence: {
      grade: "moderate",
      why: "Reviews and cohorts link irregular and very late or early sleep to worse health, but they show an association, not a cause.",
    },
    sources: [
      from(
        "kalkanis-2025",
        "Across 59 studies, irregular sleep times went with higher weight, blood pressure and rates of heart disease.",
      ),
      from(
        "huang-2020",
        "When the start of sleep varied by more than 90 minutes, heart disease was twice as common as at 30 minutes or less (HR 2.11).",
      ),
      from(
        "nikbakhtian-2021",
        "Heart disease was least common in people asleep between 22:00 and 23:00 and 25% more common after midnight, mainly in women.",
      ),
      from(
        "willoughby-2025",
        "After trips across time zones, sleep length was back within two days, but sleep times were still shifted after 15 days.",
      ),
      from(
        "wittmann-2006",
        "Introduces social jetlag, the gap between sleep times on work days and free days; it is widest in people with a late body clock.",
      ),
    ],
    limits: [
      "These are associations, most of them in middle-aged and older adults. The studies do not show that a steadier bedtime changes health.",
      "The studies do not agree on a line between a normal and a harmful spread, so none is judged.",
    ],
  },
  sleepStages: {
    id: "sleepStages",
    name: "Why sleep stages are not shown",
    what: "Deep, light and REM minutes are left out on purpose.",
    how: ["Total sleep and timing are kept; stage minutes are not used anywhere."],
    evidence: {
      grade: "moderate",
      why: "Studies against a sleep laboratory agree that trackers find sleep well and tell its stages apart only moderately.",
    },
    sources: [
      from(
        "haghayegh-2019",
        "Fitbits that estimate stages measured total sleep without a clear error, but found only 58 to 69% of the time awake.",
      ),
      from(
        "schyvens-2025",
        "Agreement on stages was moderate for a Fitbit Charge 5 (kappa 0.41) and a Fitbit Sense (0.42), where 1 is perfect.",
      ),
      from(
        "lee-2023",
        "Agreement on stages was moderate for a Fitbit Sense 2 (kappa 0.42) and lower for an Apple Watch and an Oura ring.",
      ),
    ],
    limits: ["Total sleep is right on average, but one night can be half an hour off."],
  },
  breathing: {
    id: "breathing",
    name: "Breathing rate",
    what: "Mean breaths per minute during sleep, as a slow-moving early-warning signal.",
    how: [
      `Your range: mean +/- 2.326 SD of your earlier nights (days 90 to 30 before, or the last 30 while history is short; needs ${BREATHING_MIN_NIGHTS}).`,
      "Flag when above the range or 3 breaths a minute above the mean.",
    ],
    evidence: {
      grade: "early",
      why: "Trackers measure it well, but only one study here tested it as a warning, in COVID-19.",
    },
    sources: [
      from(
        "natarajan-2021",
        "A Fitbit was 0.46 breaths a minute off a sleep laboratory; one person's nights vary by 4 to 6% before the age of 60.",
      ),
      from(
        "hermans-2024",
        "A Fitbit's breathing rate agreed well with a chest strap (0.77 on a scale to 1), and read a little high in healthy adults.",
      ),
      from(
        "heneghan-2026",
        "Breathing was about 0.6 a minute faster in the second half of a natural menstrual cycle than in the first.",
      ),
    ],
    limits: ["A trend flag only.", NEW_TRACKER],
  },
  skinTemp: {
    id: "skinTemp",
    name: "Skin temperature",
    what: "Tonight's skin temperature against your own 30-night median, from one make of tracker.",
    how: [
      "Deviation = night value - median of the previous 30 nights from trackers of the same make.",
      `Your range: two standard deviations of those nights to each side of the median (needs ${TEMP_MIN_NIGHTS}).`,
    ],
    evidence: {
      grade: "early",
      why: "Small studies show that wrist and finger temperature follow fever and the menstrual cycle; no study gives a line for one person.",
    },
    sources: [
      from(
        "shilaih-2018",
        "Wrist temperature in sleep was 0.33 C higher just after ovulation than in the fertile days before it.",
      ),
      from(
        "smarr-2020",
        "Of 50 people with COVID-19, 38 had days of raised finger temperature before they noticed symptoms.",
      ),
    ],
    limits: [
      "Room temperature and bedding move it. Context only; it never sets the verdict.",
      NEW_TRACKER,
      "The menstrual cycle is not modelled. Skin temperature is about 0.3 C higher after ovulation, so nights above your range can be the cycle and nothing else.",
    ],
  },
  spo2: {
    id: "spo2",
    name: "Blood oxygen",
    what: "Mean SpO2 during sleep.",
    how: ["Shown as a trend; no flag."],
    evidence: {
      grade: "early",
      why: "Watches differ widely from a medical oximeter, so Dincharya shows a trend and judges nothing.",
    },
    sources: [
      from(
        "hermans-2024",
        "In people with COPD, a Fitbit's blood oxygen agreed poorly with a medical oximeter (0.32 on a scale to 1) and read too high.",
      ),
      from(
        "jiang-2023",
        "Watches were between 2.2 and 5.8 points off a medical oximeter on average, depending on the maker. No Fitbit was tested.",
      ),
    ],
    limits: ["Not a medical reading."],
  },
  weightTrend: {
    id: "weightTrend",
    name: "Weight trend and rate",
    what: "A smoothed trend that ignores water swings, and a weekly rate with its uncertainty.",
    how: [
      "Weigh-ins only: the first of each day. A body scan's own weight is not a weigh-in, also when the scanner's app passes it on through the phone (same day and same weight as a scan in Dincharya).",
      "Trend: exponentially weighted mean. With a weigh-in every day it takes 10% of each new one. A day without a weigh-in still counts: 0.9 of the old value is left for each day since the last weigh-in, so after a week about half of the trend is the new weigh-in, and after a month nearly all of it.",
      `The trend line on the chart breaks where two weigh-ins are more than ${TREND_GAP_DAYS} days apart: nothing was measured there.`,
      `Rate: least-squares slope of the raw weigh-ins over the last ${RATE_WINDOW_DAYS} days (needs ${RATE_MIN_WEIGH_INS}), with a 95% interval.`,
      `Provisional rate: with fewer than ${RATE_MIN_WEIGH_INS} weigh-ins the same slope is shown as a first estimate, marked provisional, when there are at least ${PROVISIONAL_RATE.minWeighIns} weigh-ins, ${PROVISIONAL_RATE.minSpanDays} days or more lie between the first and the last, and the 95% interval is at most ${PROVISIONAL_RATE.maxHalfWidthPct}% of body weight a week on each side. A wider interval says nothing and is not shown.`,
      "Goal date: three dates from the slope and both ends of its interval; unknown when the interval includes no loss. A provisional rate gives no goal date.",
      "The target: in kg a week, which is the target band of the plan (in percent of body weight a week) times the trend weight.",
      "To go: from the trend to the nearer edge of the goal. The chart fits its axis to the weigh-ins. A goal close to them is one line at that edge; a goal further off than the weigh-ins span is named at the bottom or top of the chart, so that it does not flatten them.",
    ],
    evidence: {
      grade: "moderate",
      why: "A smoothed line and a slope with its interval are standard statistics, and studies of smart scales support them.",
    },
    sources: [
      from(
        "turicchi-2020",
        "To fill missing days of smart-scale weights, a weighted moving average and a Kalman filter came closest to the true weight (error 0.6%).",
      ),
      from(
        "orsama-2014",
        "Weight rises at the weekend and falls again from Tuesday, so one weigh-in on a Monday is not a gain.",
      ),
      from(
        "hall-2011",
        "More than 28 days of daily weights were needed to know a change in intake to within 300 kcal a day.",
      ),
      from(
        "walker-2005",
        "Describes the smoothing used here: each day keeps 0.9 of the old trend, about the same as a 20-day average.",
      ),
      from(
        "madigan-2015",
        "Weighing yourself helped as a part of a weight-loss programme, not alone; daily and weekly weighing did about equally well.",
      ),
    ],
    limits: [
      `Why ${PROVISIONAL_RATE.minWeighIns} weigh-ins over ${PROVISIONAL_RATE.minSpanDays} days: the interval of a slope is its t value times the scatter, divided by the spread of the days. The t value is 2.18 with 14 weigh-ins, 2.57 with 7 and 3.18 with 5; and weigh-ins that span half as many days give an interval twice as wide.`,
      `Why ${PROVISIONAL_RATE.maxHalfWidthPct}% of body weight a week: it is the low edge of the usual target for a loss, so an estimate on target can still be told from no loss.`,
      "The interval takes the scatter of one weigh-in as independent of the next. Where it is not, the true interval is wider.",
      "The trend lags a steady loss, so it sits above the weigh-ins while you lose.",
      "In the first days after a long gap the trend rests on few weigh-ins and stays close to them.",
    ],
  },
  lossRate: {
    id: "lossRate",
    name: "Rate of loss",
    what: "Weekly loss as a share of body weight.",
    how: [
      "Target band: your setting, up to 1% of body weight a week; the default is 0.5-1.0%.",
      "In kg a week: the band times the trend weight, so the target stands in the unit of the rate (0.37 to 0.74 kg a week at a trend of 74 kg). The rate is set against it as the two are shown, to 0.01 kg.",
      "Only a goal below the trend is a loss, and only then is there a loss target. A goal that is reached, a goal above the trend, and no goal at all have none.",
      "A verdict is coloured only when the whole 95% interval of the full rate is in the same place against the target; otherwise it reads as likely. A provisional rate is placed against the target in words and is never coloured; no change is advised from it.",
    ],
    evidence: {
      grade: "early",
      why: "The target comes from one small trial and one review in people who lift weights; a meta-analysis in other adults found that pace mattered little for lean mass.",
    },
    sources: [
      from(
        "ashtary-larky-2020",
        "In adults with overweight, slow loss took off 1 kg more fat than fast loss of the same weight, but lean mass did not clearly differ.",
      ),
      from(
        "garthe-2011",
        "Athletes who lost 0.7% a week gained 2.1% lean mass; those who lost 1.0% a week kept theirs but gained none.",
      ),
      from(
        "helms-2014",
        "A review for natural bodybuilders advises a loss of 0.5 to 1% of body weight a week to keep muscle.",
      ),
      from(
        "deller-2026",
        "Exercise on top of a diet kept 0.87 kg more lean mass, nearly half of what the diet alone took.",
      ),
    ],
    limits: [
      "The target is a default for people who lift, not a line between safe and unsafe. In people with overweight, faster loss has not clearly cost more lean mass.",
      "Exercise while you lose weight has better evidence for keeping lean mass than the pace has.",
    ],
  },
  energy: {
    id: "energy",
    name: "Maintenance estimate",
    what: "Rough maintenance calories from your weight trend and your planned intake.",
    how: [
      "Maintenance = planned daily intake + 7,700 kcal x kg lost per day, with the slope's 95% interval.",
    ],
    evidence: {
      grade: "moderate",
      why: "Weight change is a tested way to find intake, but Dincharya uses its simplest form and takes your planned intake as eaten.",
    },
    sources: [
      from(
        "sanghvi-2015",
        "A model fed only with body weights found a person's change in intake to within 215 kcal a day of laboratory methods (typical error).",
      ),
      from(
        "hall-2008",
        "The fixed 7,700 kcal per kg fits people with more than 30 kg of fat; leaner people need a smaller deficit for each kg.",
      ),
      from(
        "hall-2011",
        "More than 28 days of daily weights were needed to know a change in intake to within 300 kcal a day.",
      ),
      from("fuller-2020", "Of nine brands of wearable, none measured energy use accurately."),
    ],
    limits: [
      "Only as right as the plan was eaten; at best +/- 200-300 kcal. Tracker calories are never used.",
      "With less than about 30 kg of body fat, 7,700 kcal for each kg is too much, so the estimate comes out somewhat high while you lose.",
    ],
  },
  bodyComp: {
    id: "bodyComp",
    name: "Body scans",
    what: "InBody results, with a change counted only when it is larger than the scanner's own noise.",
    how: [
      `Real change: body fat ${SCAN_MDC.fatPct} points or more, fat or lean mass ${SCAN_MDC.fatKg} kg or more, between scans taken fasted in the morning.`,
    ],
    evidence: {
      grade: "moderate",
      why: "One study measured the noise of these scanners in healthy adults, and its limits are close to the ones used here.",
    },
    sources: [
      from(
        "mclester-2020",
        "From one day to another, InBody noise was up to 2.7 points of body fat, 2.4 kg of fat and 2.3 kg of lean mass.",
      ),
      from(
        "nice-2025",
        "NICE advises against bioimpedance, the method of these scanners, as a replacement for body-mass index.",
      ),
    ],
    limits: [
      "For the least precise model in that study the noise was 2.7 points and 2.4 kg of fat, a little more than the lines used here, so a change just past a line can still be noise.",
      "A scale-type scan (BIA) reads fat lower than an X-ray scan (DXA): compare scans with each other, not with other methods.",
    ],
  },
  ffmi: {
    id: "ffmi",
    name: "Fat-free mass index",
    what: "Lean mass divided by height squared: how much muscle and other lean tissue you carry for your height.",
    how: [
      "(Weight - fat mass) / height in metres squared, from the latest scan.",
      "Shown beside the median for adults aged 18 to 34 of your sex: 18.9 for men, 15.4 for women.",
    ],
    evidence: {
      grade: "early",
      why: "The reference values come from one group of healthy White adults, and the index is not tied to an outcome here.",
    },
    sources: [
      from("schutz-2002", "The median fat-free mass index at 18-34 years was 18.9 in men and 15.4 in women."),
    ],
    limits: [
      "The reference group was healthy White adults in Switzerland, measured by bioimpedance; it is a guide, not a target.",
      "A scan that reads fat too low reads lean mass too high.",
    ],
  },
  bmi: {
    id: "bmi",
    name: "Body-mass index",
    what: "Your weight for your height, set against the bands of the national guideline.",
    how: [
      "Weight, from the trend, divided by height in metres squared.",
      "Standard bands: healthy from 18.5, overweight from 25, obesity from 30. Lower bands: overweight from 23, obesity from 27.5. You choose between them in Settings.",
    ],
    evidence: {
      grade: "moderate",
      why: "The bands are those of a national guideline, but they were made for groups, and BMI cannot tell muscle from fat.",
    },
    sources: [
      from(
        "nice-2025",
        "Overweight starts at 25, and at 23 for people with an Asian, Middle Eastern, Black African or African-Caribbean family background.",
      ),
      from(
        "ashwell-2012",
        "Waist-to-height ratio picked out people with diabetes, high blood pressure or heart disease 4 to 5% better than BMI did.",
      ),
    ],
    limits: [
      "A person with a lot of muscle can be in the overweight band with little body fat. Read it beside your waist and a body scan.",
    ],
  },
  waist: {
    id: "waist",
    name: "Waist-to-height ratio",
    what: "Waist divided by height, the simplest measure of central fat.",
    how: [
      "NICE bands: 0.40-0.49 healthy, 0.50-0.59 increased, 0.60 or more high. Measure midway between the lowest rib and the hip bone, after breathing out.",
      "The bands are applied only to a measurement taken at that site. A tape at the navel or at the narrowest point reads differently, so those are shown as ratios without a band.",
    ],
    evidence: {
      grade: "strong",
      why: "A national guideline and two large meta-analyses support this ratio as a sign of risk.",
    },
    sources: [
      from(
        "nice-2025",
        "Healthy is 0.40 to 0.49, increased risk 0.50 to 0.59 and high risk 0.60 or more, for both sexes and all ethnic groups with a BMI under 35.",
      ),
      from("jayedi-2020", "Each 0.1 higher ratio went with a 24% higher risk of death."),
      from(
        "ashwell-2012",
        "The ratio picked out people with diabetes, high blood pressure or heart disease 4 to 5% better than body-mass index.",
      ),
      from(
        "nevill-2023",
        "One fixed line for every height marks short adults as at risk too often and tall adults too seldom.",
      ),
    ],
    limits: [
      "A sign of risk in groups of people, not a diagnosis. It is not meant for a BMI of 35 or more, and it is a little harsh for short people.",
    ],
  },
  trainingLoad: {
    id: "trainingLoad",
    name: "Training load",
    what: "Heart-rate training load for cardio, and a separate count for strength work.",
    how: [
      "Banister TRIMP per minute: HRr x 0.64 x e^(1.92 x HRr) for men (0.86 and 1.67 for women), HRr = (HR - rest) / (max - rest).",
      "Fitness: 42-day exponentially weighted load. Fatigue: 7-day. Form: yesterday's fitness minus fatigue.",
      "Strength sessions count as minutes and sessions only: wrist HR undercounts lifting and is itself wrong during sets.",
      `Reading the two numbers: fitness is your usual daily load over about six weeks, so it is set against its own value ${LOAD_LOOKBACK_DAYS} days before. Fatigue is the load of the last week, so it is set against fitness: above it, the week was harder than your usual; below it, easier. Two numbers closer than ${LOAD_LEVEL_SHARE * 100}% of the larger one, or than one point, read as level. Neither has a target, so neither is coloured.`,
      `Weeks against the plan: a gym session or a run counts from ${PLAN_SESSION_MIN} minutes. A past week met the plan when its gym sessions and its runs each reach the plan's number for a week. The plan of a past week is not kept, so every past week is held against the plan as it is now. The week still running is not counted, and neither is a week from before your record began.`,
    ],
    evidence: {
      grade: "design choice",
      why: "The model is old and widely used, but its constants differ between people and studies of it are very small.",
    },
    sources: [
      from(
        "morton-1990",
        "Describes the model: each session adds to fitness and to fatigue, and both fade with time.",
      ),
      from(
        "manzi-2009",
        "In 8 runners, load with each person's own weighting followed race times closely (r = -0.77 to -0.82); load with group weights did not.",
      ),
      from(
        "hellard-2006",
        "In 9 elite swimmers fitness faded with a constant of 38 days (17 to 59) and fatigue with 19 days (6 to 32).",
      ),
      from(
        "impellizzeri-2020",
        "There is no evidence that the ratio of recent to usual load helps to prevent injury, so it is not shown.",
      ),
      from(
        "dalen-lorentsen-2021",
        "Football teams that planned training by that ratio had as many health problems as teams that did not (relative risk 1.01).",
      ),
      from("yun-2026", "A Fitbit read 19.6 bpm low against an ECG straight after each set of lifting."),
    ],
    limits: [
      "Descriptive only; it does not predict injury or performance.",
      "The 42 and 7 days are conventions, and so is the weighting of heart rate, which is an average for men or for women. Compare your load only with your own.",
    ],
  },
  intensity: {
    id: "intensity",
    name: "Easy and hard cardio",
    what: "How the minutes of your cardio split by effort over 28 days.",
    how: [
      "Easy is zones 1 and 2, moderate is zone 3, hard is zones 4 and 5. Minutes below zone 1 are left out.",
      "There is no mark to aim for: no split is clearly best for people who train a few hours a week.",
    ],
    evidence: {
      grade: "early",
      why: "The 80% split describes elite athletes, and trials in recreational athletes find no split that is clearly best.",
    },
    sources: [
      from(
        "rosenblat-2025",
        "No split gave clearly better fitness or race times; recreational athletes may gain more from moderate work than competitive ones.",
      ),
      from(
        "silva-oliveira-2024",
        "Mostly easy training with some very hard work raised VO2 max slightly more, but only in highly trained athletes; race times did not differ.",
      ),
      from(
        "seiler-2010",
        "Athletes who train 10 to 13 times a week do about 80% of their sessions at low intensity.",
      ),
    ],
    limits: [
      "For someone who trains a few hours a week the best split is not known, so the share is not judged.",
      "The 80% counts whole sessions, not minutes. A hard session has easy minutes too, so by minutes those athletes are higher than 80%.",
    ],
  },
  hrZones: {
    id: "hrZones",
    name: "Heart-rate zones",
    what: "Zones from your own heart-rate reserve, not from 220 minus age.",
    how: [
      "Rest: median over 7 nights of the lowest 2-hour mean during sleep.",
      "Max: the highest 30-second mean inside workouts in the last year, confirmed by a second session within 3 bpm; Tanaka (208 - 0.7 x age) when that is higher; your own setting wins.",
      "Zone edges at 50, 60, 70, 80 and 90% of reserve.",
      `A session's numbers are set against the summary of the tracker that recorded it. Mean heart rates agree when they are at most ${HR_AGREE_BPM} bpm apart, and vigorous minutes at most ${VIGOROUS_AGREE_MIN} minute apart, as whole numbers: that much is rounding, and a minute at the edge of a zone. The page counts the sessions that agree in one line and draws the two numbers only where they are further apart: Dincharya's as a dot, the tracker's as a grey ring.`,
    ],
    evidence: {
      grade: "moderate",
      why: "Guidelines define effort by heart-rate reserve; any formula from age is poor for one person.",
    },
    sources: [
      from(
        "garber-2011",
        "The American College of Sports Medicine sets moderate effort at 40 to 59% of heart-rate reserve and vigorous effort at 60 to 89%.",
      ),
      from(
        "schumann-2025",
        "A European expert group recommends zones from heart-rate reserve, a night heart rate as rest and the highest 15 to 30 seconds as maximum.",
      ),
      from(
        "tanaka-2001",
        "Maximum heart rate falls with age as 208 - 0.7 x age, the same for men and women.",
      ),
      from(
        "nes-2013",
        "Older formulas were too low over the age of 30, and the study's own formula still had a standard error of 11 bpm.",
      ),
    ],
    limits: ["Any formula is about +/- 20 bpm for one person; a measured maximum replaces it."],
  },
  vo2max: {
    id: "vo2max",
    name: "Cardio fitness",
    what: "The tracker's VO2 max estimate, placed in a percentile band for your age and sex.",
    how: [
      `Median of the last 28 days, shown with a +/- ${VO2_LIMITS} ml/kg/min band and its percentile band (FRIEND registry, 2015).`,
    ],
    evidence: {
      grade: "moderate",
      why: "Fitness is a strong marker of health, but a wrist estimate can be far off for one person.",
    },
    sources: [
      from(
        "lang-2024",
        "Each step of 1 MET (3.5 ml/kg/min) higher fitness went with an 11 to 17% lower risk of death.",
      ),
      from(
        "kodama-2009",
        "Each step of 1 MET higher fitness went with a 13% lower risk of death and 15% less heart disease.",
      ),
      from(
        "molina-garcia-2022",
        "Watches that use a run were right on average, but for one person up to 10 ml/kg/min off; without exercise data, up to 17.",
      ),
      from(
        "kaminsky-2015",
        "The median VO2 max fell from 48.0 at 20-29 years to 24.4 at 70-79 in men, and from 37.6 to 18.3 in women.",
      ),
    ],
    limits: [
      "The studies of fitness and health measured it in a laboratory, not at the wrist.",
      "The registry holds ages 20 to 79. Outside them you are compared with the nearest group, and the page says which.",
      `The +/- ${VO2_LIMITS} is for an estimate made from a run. Without exercise data the error for one person was up to 17 ml/kg/min, so your own trend says more than your percentile.`,
    ],
  },
  rhrLongTerm: {
    id: "rhrLongTerm",
    name: "Long-term resting heart rate",
    what: "The 90-night median of sleeping heart rate and its direction.",
    how: ["Median of nightly values over 28 and 90 nights; a change counts above 3 bpm held for 4 weeks."],
    evidence: {
      grade: "moderate",
      why: "A large meta-analysis links a higher resting heart rate to earlier death; only one small cohort here measured it at night, and a fall has not been shown to help.",
    },
    sources: [
      from("zhang-2016", "Each 10 bpm higher resting heart rate went with a 9% higher risk of death."),
      from(
        "johansen-2013",
        "Of day, night and 24-hour heart rate, only the night value still went with heart disease after other risks were counted.",
      ),
      from(
        "nauman-2011",
        "A rise from under 70 to over 85 bpm in ten years went with twice the deaths from heart disease; a fall showed no general benefit.",
      ),
    ],
    limits: [
      "Resting heart rate awake is usually higher than in sleep, so the levels in these studies do not carry over.",
      "These are associations. The studies do not show that bringing the value down adds years.",
    ],
  },
  steps: {
    id: "steps",
    name: "Steps",
    what: "Daily steps, merged across your devices by Dincharya so that no moment is counted twice.",
    how: [
      "The raw step records of every device are merged in order of trust: a Fitbit or Google tracker, then a watch, then a phone, then an app.",
      "Where two records cover the same time, the more trusted one counts; the other adds only the part of its time that nothing better covers.",
      "A whole-day total written by an app is never spread over the day. Google's own merged total does that, which counts such days about twice.",
      "The day's total is the larger of two counts: the sum of the merged records, or the app's own total for that day. A device misses steps only when it is not worn, so the larger count is the fuller one. The two are never added.",
      "Hour-by-hour views use the merged records only; then 28- and 90-day medians of the daily totals.",
    ],
    evidence: {
      grade: "strong",
      why: "Meta-analyses of many cohorts agree on the shape of the link between daily steps and health.",
    },
    sources: [
      from(
        "ding-2025",
        "At 7,000 steps a day the risk of death was 47% lower than at 2,000; the curve starts to level off at 5,000 to 7,000.",
      ),
      from(
        "paluch-2022",
        "The risk of death fell with more steps up to 8,000-10,000 a day under the age of 60, and up to 6,000-8,000 from 60.",
      ),
      from(
        "master-2022",
        "With people's own Fitbits, more steps went with less new disease; for diabetes and high blood pressure this levelled off at 8,000-9,000.",
      ),
      from("chevance-2022", "A Fitbit counts about 3 steps a minute too few on average."),
      from(
        "tudor-locke-2015",
        "The same people had 9,301 steps a day from the wrist and 6,743 from the waist.",
      ),
    ],
    limits: [
      "These are associations: people who are ill also walk less.",
      "Wrist devices count more steps in daily life than the hip devices used in many of the cohorts, so 8,000 on the wrist is less walking than 8,000 in those studies.",
    ],
  },
  cadence: {
    id: "cadence",
    name: "Brisk minutes",
    what: "Minutes walking or running at 100 steps a minute or more (moderate), 130 or more (vigorous).",
    how: [
      "From minute-level steps only; coarse data from older devices is skipped.",
      "Peak 30: the mean of your 30 highest step-minutes of the day.",
    ],
    evidence: {
      grade: "moderate",
      why: "Laboratory studies agree on 100 steps a minute as moderate effort; whether pace adds to the number of steps is disputed.",
    },
    sources: [
      from(
        "tudor-locke-2019",
        "At 21-40 years, 100 steps a minute meant moderate effort (3 METs) in 91% of cases, and 130 vigorous effort (6 METs) in 71%.",
      ),
      from(
        "tudor-locke-2020",
        "At 41-60 years the same lines held: 100 steps a minute for moderate and 130 for vigorous effort.",
      ),
      from(
        "tudor-locke-2021",
        "At 61-85 years 100 steps a minute was moderate too, but only 6 of 98 people reached vigorous effort by walking.",
      ),
      from(
        "paluch-2022",
        "A faster best half hour went with a 33% lower risk of death at equal steps; time at 100 steps a minute or more did not.",
      ),
      from(
        "del-pozo-cruz-2022",
        "A faster best half hour went with less disease and death, on top of the number of steps.",
      ),
      from(
        "saint-maurice-2020",
        "With the number of steps counted, a faster pace no longer went with a lower risk of death.",
      ),
    ],
    limits: [
      "The two lines are averages: for one person the same step rate can be easier or harder.",
      "Over 60, few people reach vigorous effort by walking, so 130 steps a minute is a guess at that age.",
      "The cohorts disagree on whether pace matters once the steps are counted.",
    ],
  },
  mvpa: {
    id: "mvpa",
    name: "Activity minutes",
    what: "Weekly moderate and vigorous minutes, against the WHO guideline.",
    how: [
      "Moderate + 2 x vigorous minutes over 7 days; a minute counts from cadence, or from heart rate at 40%+ of reserve inside a workout.",
      "Because brisk walking counts by its step rate, also outside a workout, the total is usually higher than a tracker's own zone minutes.",
      "Target: 150-300.",
    ],
    evidence: {
      grade: "strong",
      why: "The WHO guideline and a meta-analysis of more than 30 million adults support the target; how Dincharya counts a minute is its own rule.",
    },
    sources: [
      from(
        "bull-2020",
        "WHO advises 150-300 minutes of moderate or 75-150 of vigorous activity a week, and muscle-strengthening work.",
      ),
      from(
        "garcia-2023",
        "At about 150 minutes a week the risk of death was 31% lower than with none; beyond 300 the extra gain was small and uncertain.",
      ),
      from(
        "ekelund-2019",
        "With activity measured by a sensor, the most active quarter had about half the risk of death of the least active quarter.",
      ),
      from(
        "khurshid-2023",
        "With 150 minutes or more, one or two active days a week went with as low a risk of heart disease as activity on more days.",
      ),
      from(
        "garber-2011",
        "The American College of Sports Medicine starts moderate effort at 40% of heart-rate reserve.",
      ),
    ],
    limits: [
      "Most of the studies behind the target asked people how active they were. A sensor counts other minutes, so 150 on a device is not exactly the 150 of the guideline.",
    ],
  },
  still: {
    id: "still",
    name: "Time still",
    what: "Waking minutes with no steps, and the longest unbroken still stretch.",
    how: [
      "A waking minute outside sleep and workouts with zero steps is still; a stretch ends after 2 minutes with steps.",
    ],
    evidence: {
      grade: "moderate",
      why: "Meta-analyses link long sitting to earlier death; they measured sitting, not stillness as the wrist sees it.",
    },
    sources: [
      from(
        "ekelund-2020",
        "With sensors, 30 to 40 minutes of moderate activity a day weakened the link between long sitting and death.",
      ),
      from(
        "ekelund-2016",
        "By people's own reports, more than 8 hours of sitting carried no extra risk of death with 60-75 minutes of moderate activity a day.",
      ),
      from(
        "diaz-2017",
        "People whose sitting came in the longest stretches had nearly twice the risk of death of those with the shortest (HR 1.96).",
      ),
      from(
        "gale-2026",
        "Short breaks from sitting lowered the rise in blood sugar after a meal; walking breaks did most.",
      ),
      from("bull-2020", "WHO advises to sit less, but found too little evidence to set a limit."),
    ],
    limits: [
      "The wrist sees stillness, not posture: standing still counts as still.",
      "WHO found too little evidence for a safe limit, so no still stretch is judged.",
    ],
  },
  runEfficiency: {
    id: "runEfficiency",
    name: "Run efficiency",
    what: "Speed per heartbeat on runs with distance: a field marker of aerobic fitness.",
    how: ["Efficiency = metres per minute / mean heart rate, on runs of 15 minutes and 2 km or more."],
    evidence: {
      grade: "early",
      why: "One study in recreational runners, with an index that also uses resting and maximum heart rate.",
    },
    sources: [
      from(
        "vesterinen-2014",
        "A heart rate and speed index followed the change in peak speed (r = 0.43-0.61) and in VO2 max (r = 0.49).",
      ),
      from(
        "buchheit-2014",
        "Heart rate at the same easy speed varies by about 3% from day to day in athletes.",
      ),
    ],
    limits: [
      "Dincharya's number is simpler than the index in that study: it leaves out resting and maximum heart rate.",
      "Compare like with like: route, heat and time of day move it. A change counts above 3-4% across 3 runs.",
    ],
  },
  patterns: {
    id: "patterns",
    name: "Patterns",
    what: "Associations in your own data, tested with statistics before they are shown.",
    how: [
      "Each question compares an outcome after days with and without an exposure (for example, a workout after 19:00).",
      `Welch t-test with the variance inflated for day-to-day autocorrelation; Benjamini-Hochberg across all questions; shown at q below ${PATTERN_Q_MAX.toFixed(2)} with at least ${PATTERN_MIN_DAYS} days in each group.`,
      'Each tested question shows its difference with the 95% interval of that difference, and one line. "Held up": the result passed the correction. "Not after correcting": the interval excludes zero, but many questions are asked at once, so some intervals exclude zero by chance alone, and this result did not pass the correction for the number of questions asked. "No clear difference": the interval includes zero.',
      "The picture of a row is that interval on a line through zero, with a dot at the difference. Rows with the same unit share one scale, so their intervals can be compared.",
    ],
    evidence: {
      grade: "design choice",
      why: "The statistics are standard, but data from one person's ordinary days cannot show a cause.",
    },
    sources: [
      from(
        "benjamini-1995",
        "Gives the correction used here: it limits the share of false results among those that are shown.",
      ),
      from(
        "daza-2018",
        "Sets out what a person's own records can say about cause, and why an experiment on yourself should follow.",
      ),
    ],
    limits: ["Associations, not causes. A planned experiment beats a pattern."],
  },
};

export function method(id: keyof typeof METHODS): Method {
  const m = METHODS[id];
  if (!m) throw new Error(`unknown method ${id}`);
  return m;
}
