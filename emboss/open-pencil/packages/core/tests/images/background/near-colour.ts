/**
 * Pictures added after the ones kept aside were scored: one of those lost a sole that was almost
 * the background's colour under grain, without a word. The first four led to the check for that;
 * the `second` ones were drawn before the check was written and scored once after it.
 */
import { across, down, flat, lamp, type TestPicture } from './pictures'
import * as subjects from './subjects'

const S = subjects.SHADOW_SHAPES
const KIND = "part in nearly the background's colour, grain"

export const NEAR_COLOUR_PICTURES: readonly TestPicture[] = [
  {
    name: 'near-shoe-cool',
    kind: KIND,
    width: 1200,
    height: 900,
    expected: 'careful',
    subject: subjects.shoe([40, 90, 140], [90, 150, 200]),
    background: flat([247, 249, 250]),
    noise: 3,
    jpeg: 85
  },
  {
    name: 'near-mug-cream',
    kind: KIND,
    width: 1000,
    height: 1000,
    expected: 'careful',
    subject: subjects.mug([243, 238, 226], [250, 246, 238]),
    background: flat([248, 244, 234]),
    noise: 4
  },
  {
    name: 'grain-soft-shadow',
    kind: 'soft shadow, grain',
    width: 1600,
    height: 1600,
    expected: 'do',
    subject: subjects.bottle([120, 40, 40], [200, 90, 80]),
    background: flat([238, 238, 240]),
    shadow: (brush) => brush.blurred(S.under, 0.3, 4),
    noise: 3,
    jpeg: 85
  },
  {
    name: 'grain-lamp',
    kind: 'uneven light, grain',
    width: 1200,
    height: 1200,
    expected: 'do',
    subject: subjects.mug([30, 60, 120], [80, 120, 190]),
    background: lamp([236, 230, 220], [205, 198, 190]),
    noise: 4
  },
  {
    name: 'second-shoe-jpeg',
    kind: KIND,
    width: 2400,
    height: 1800,
    expected: 'careful',
    second: true,
    subject: subjects.shoe([140, 40, 90], [210, 100, 150]),
    background: flat([252, 251, 249]),
    noise: 2.5,
    jpeg: 70
  },
  {
    name: 'second-mug-grey',
    kind: KIND,
    width: 1400,
    height: 1100,
    expected: 'careful',
    second: true,
    subject: subjects.mug([206, 208, 212], [214, 216, 220]),
    background: flat([213, 213, 213]),
    noise: 4,
    jpeg: 85
  },
  {
    name: 'second-plate-warm',
    kind: KIND,
    width: 900,
    height: 1000,
    expected: 'careful',
    second: true,
    subject: subjects.plate([236, 228, 214], [242, 236, 224], [222, 212, 196]),
    background: flat([240, 235, 225]),
    noise: 3
  },
  {
    name: 'second-shoe-gradient',
    kind: KIND,
    width: 1600,
    height: 1200,
    expected: 'careful',
    second: true,
    subject: subjects.shoe([30, 110, 90], [90, 180, 150]),
    background: down([252, 252, 252], [242, 242, 244]),
    noise: 3
  },
  {
    name: 'second-bottle-shadow',
    kind: 'soft shadow, grain, JPEG',
    width: 1500,
    height: 1500,
    expected: 'do',
    second: true,
    subject: subjects.bottle([30, 60, 130], [90, 130, 210]),
    background: flat([244, 242, 238]),
    shadow: (brush) => brush.blurred(S.under, 0.35, 4),
    noise: 3,
    jpeg: 80
  },
  {
    name: 'second-ball-sky',
    kind: 'gradient, grain',
    width: 1100,
    height: 1100,
    expected: 'do',
    second: true,
    subject: subjects.ball,
    background: across([150, 190, 230], [185, 212, 240]),
    noise: 3
  },
  {
    name: 'second-bust-beige',
    kind: 'touches the edge, grain, JPEG',
    width: 1200,
    height: 1500,
    expected: 'do',
    second: true,
    subject: subjects.person([45, 30, 25], [50, 110, 100], { strands: 70, seed: 21 }),
    background: flat([222, 208, 188]),
    noise: 2,
    jpeg: 75
  },
  {
    name: 'second-plant-lamp',
    kind: 'thin parts, uneven light, grain',
    width: 1300,
    height: 1300,
    expected: 'do',
    second: true,
    subject: subjects.plant,
    background: lamp([245, 241, 232], [216, 210, 198]),
    noise: 3
  }
]
