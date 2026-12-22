# Design

How Dincharya looks and behaves, and why. The values are in [`tokens.css`](apps/web/src/styles/tokens.css); this page says what they mean.

## The idea

A room with soft light. The background is air: three slow drifts of pale sea blue with a little grain. Content lies on cards that let the air through; controls float above them on glass that bends what is under its edge. The room takes its colour from the day: aqua when a person is ready, warm when the day asks for care, rose when it asks for rest.

One screen answers one question, and the answer comes before its reasons:

1. the answer, as a picture and one sentence;
2. the numbers it is made from;
3. the research behind them, one tap away, never hidden and never in the way.

## Layers

| Layer | Made of | Used for |
|---|---|---|
| Air | `Backdrop`, `Air`: three drifting colours by mood | behind everything, never carries meaning alone |
| Card | `.card`: translucent white (`--card`), a light rim, a soft shadow | content |
| Well | `--well`: a shallow tint inside a card | a small number, a study, a row that can be opened |
| Glass | `.glass` with `Lens`: blur, saturation, a bent edge | the sidebar, the tab bar, the bar of the day: what floats and stays |
| Sheet | `Sheet`: near-solid glass over a blurred page | the research of a number, a table, a form |

Glass is for controls only. Text on glass always has the solid tint of the glass behind it, and with "reduce transparency" every layer becomes solid.

Corners are concentric: the corner of a card (26 px on a phone, 28 px on a desktop) less its padding is the corner of what lies in it.

## What a colour says

Colour has jobs, and each colour has one.

| Colour | Says | Never used for |
|---|---|---|
| Sea blue (`--s1`, `--grow-*`, `--steady-*`) | the product: progress, evidence, a steady day | a warning |
| Green (`--band`, `--good-ink`) | the person's own range, and a target that was met | decoration |
| Orange (`--out`) | outside the range or the target, and nothing else | a brand accent |
| Red (`--alert`) | a rest the body asks for, and what failed | a value that is only high |
| Grey (`--s-mute`) | the tracker's own number, beside Dincharya's | a disabled look for real data |

People have a colour too (`--p1` to `--p4`), used only to say whose line it is. There is no purple and no yellow in the product. Every colour has a pair for the dark theme, where orange stays the brightest mark, so what is out of range is still seen first.

No colour is the only sign of anything: a state has its word, a series has its shape, a day has its mark.

## Type

The system's own font, with Geist where the system has none good enough, and rounded figures for numbers. Numbers in a column or on a chart are tabular. The title of a page is 34 to 40 px and tight; a score is 72 to 88 px; body text is 15 to 16 px and never lighter than `--ink-3`. Units are small and beside their number, and a number never breaks from its unit.

## Signature pieces

- **The vessel** (`Vessel`). The score of the day is liquid in a glass: its level is the score and its colour the verdict. A provisional score is smaller, grey and marked.
- **The evidence button** (`Method`). A gauge of three and "8 studies", on the head of every card with a number. It opens the grade and its reason, today's own sum, the studies, the steps of the method and its limits, in that order.
- **The study card** (`Study`). The finding first, in one plain sentence; then the kind of study and the number of people, with a bar in steps of ten, so that a study of 17 people looks small beside one of 90,000.
- **The sleep dial** (`SleepDial`). The night on a 24-hour clock, with the target as an arc outside it.
- **The line of the day** (`DayTrace`). Heart rate against the person's own usual range at that hour, and under it what they were doing.
- **The hours of a day** (`DayHours`). Each hour as a bar on the usual range of that hour, with its steps; the hours asleep are one line.
- **The switch of people** (`WhoSwitch`). Two people and both of them together in one capsule: the part that is chosen opens to its name, the others draw in to a face. The page of both is a state of this switch and not a section.
- **The strip of days** (`DayStrip`). Weeks of scores as small tubes; each one opens its day.

## Charts

- The person's own range is a green band behind the data. A dot outside it is orange.
- Dincharya's number is a solid mark. The tracker's is an open grey ring or a dashed grey line.
- A gap in the data is a gap in the line. Nothing is guessed across it.
- A chart names its unit once, labels its last point, and needs no legend for one series.
- Every chart has a table behind its table button, and its arrow keys read it point by point.

## Quiet

What is not needed to read a screen is not on it. A shortcut is not printed on its button, a control that few would miss is left out, and a sheet is as wide as what it holds. A table of numbers is a picture first: bars, bands and one line for hours that say the same.

## Motion

Motion says where something came from. A tile grows into its page, a sheet rises from its button, a number counts to its value once, a chart is drawn from the left. It lasts 200 to 600 ms on a curve that settles (`--ease`), or with a little mass for what floats (`--spring`). Nothing loops except the air and a beating heart. With "reduce motion" all of it stops.

## Two surfaces

Under 900 px it is a phone app: five tabs at the bottom, the day in a capsule at the top, pages that turn with a finger, sheets that can be pulled down. From 900 px it is a website: a glass sidebar, two columns, tables with room, and a keyboard (the arrow keys turn the day). Both show the same view of the engine, in the same words.

A touch target is at least 44 px, also on a wide touch screen.

## Forms

A field is the thing it sets: a stepper for a number, a dial for a bedtime, a row of choices for a few options, a switch for yes and no. A form says what is wrong beside the field, in words that say how to put it right. Changes stay until they are saved or dropped on purpose.

## Words

"Language" in [PRODUCT.md](PRODUCT.md) has the rules. On a page:

- A state is said against the person: "2 h 13 under need", not "poor".
- What is missing is counted: "5 of 14 nights so far", not "not enough data".
- A button says what it does.
- An empty card says what fills it.

## Before a change is done

Look at it on a phone (390 and 320 px) and a desktop, in both themes, with the demo's people, with one person only, and with no data at all. `node tools/shot.mjs --check` lists what overflows and what is too small to touch.
