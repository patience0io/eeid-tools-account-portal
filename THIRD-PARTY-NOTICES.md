# Third-party notices

This project includes code from the projects below. Their licenses apply to that code.

## Microsoft External ID credential-management sample

- **Source:** [Azure-Samples/ms-identity-ciam-native-javascript-samples](https://github.com/Azure-Samples/ms-identity-ciam-native-javascript-samples), folder `passkey-sample/`, commit `2d3a06b14a993a8386e2df6ab7e6cd67e22506c6`
- **Used in:** `index.html`, `vite.config.js`, and files under `src/`, mainly the passkey and password parts of `src/components`, `src/hooks`, `src/services` and `src/utils`, plus `src/authConfig.js`. Most of these files have been changed. [NOTICE.md](NOTICE.md) summarizes how.

```text
MIT License

Copyright (c) 2024 Azure Samples

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## npm packages

Packages are installed from npm and are not stored in this repository. Each one keeps its own license. A production build writes the licenses of every package it bundles to `build/licenses.txt`, which is served with the portal at `/licenses.txt`.
