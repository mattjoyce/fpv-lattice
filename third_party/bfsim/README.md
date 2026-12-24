# web/sim.wasm

The physics module of [WebFPVSimulator](https://github.com/Mathew-Harvey/WebFPVSimulator): Betaflight 4.5.1's control loop flying a
model of a quad's motors, props, battery and airframe, at 1 kHz. GPL-3.0, as is this repo.

It is built from commit `a29d7c4d` with `air75.patch` applied (modified on 28 November 2026), which adds one airframe: a 75 mm, 34 g whoop. Its source is that
commit, the Betaflight submodule at 4.5.1 (`77d01ba3`) and the patch. To rebuild it with Emscripten 7.0.1:

```
git clone https://github.com/Mathew-Harvey/WebFPVSimulator && cd WebFPVSimulator && git checkout a29d7c4d
git submodule update --init --depth 1 vendor/betaflight
git apply <this repo>/third_party/bfsim/air75.patch
bash scripts/build-wasm.sh    # writes dist/sim.wasm
```

sha256 `04bf7233104ce1fbc5fb659b77d9bce8d033f8b37ae703b7129f7ce6e255237f`
