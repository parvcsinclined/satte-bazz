# Where the shapes of heads and bodies come from

The people at the table are made by the scripts in `tools/models/`. They start from two free sources. Both allow use, change and sharing.
Everything else (skin pictures, hair, beards, clothes, hats, movement) is made by the scripts themselves.

## heads.bin, heads.json: heads, facial expressions

Taken from **ICT-FaceKit** by the USC Institute for Creative Technologies, https://github.com/ICT-VGL/ICT-FaceKit.
Changed: twelve new faces were mixed from it, the number of points was reduced, the layout was packed.

> MIT License
>
> Copyright (c) 2020 USC Institute for Creative Technologies
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

## bodies.bin, bodies.json: builds, skeletons, hands

Taken from the base mesh and body shapes of **MakeHuman**, https://www.makehumancommunity.org, released as CC0 1.0 (public domain).
The picture of the skin of hands and arms (`client/public/3d/cast/hands.webp`) is made from a CC0 skin from the same project.
