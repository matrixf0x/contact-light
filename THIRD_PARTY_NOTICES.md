# Third-party notices

- physics/: fork of planck.js 1.5.0 by Erin Catto and Ali Shakiba (https://github.com/piqnt/planck.js), MIT,
  physics/LICENSE.txt. planck.js is a port of Box2D by Erin Catto. Changed: the calls to the host maths
  library go through src/common/DeterministicMath.ts.
- src/common/DeterministicMath.ts takes its coefficients and argument reduction from fdlibm:
  Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved. Developed at SunSoft, a Sun Microsystems,
  Inc. business. Permission to use, copy, modify, and distribute this software is freely granted, provided
  that this notice is preserved.
- phaser (npm), MIT: installed by npm, not stored here.
- Body and vehicle figures come from NASA publications; the sources are named beside the data.
