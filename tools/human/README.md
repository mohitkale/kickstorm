# Footballer body builder

`build_human.py` turns the CC0 [MakeHuman](https://github.com/makehumancommunity/makehuman) assets into the skinned footballer mesh the game loads.

```bash
git clone --depth 1 https://github.com/makehumancommunity/makehuman /tmp/makehuman
python3 -m pip install numpy fast-simplification
python3 tools/human/build_human.py /tmp/makehuman public/models
```

It writes three levels of detail: `footballer-full.bin` (about 27k triangles, laptops), `footballer-high.bin` (16k, phones) and `footballer-low.bin` (7k, low-end phones).

File format (`KSH2`, little endian): 4-byte magic, uint32 JSON length, JSON metadata (bones with rest head positions, regions, eye centres), then positions (float32 x3), skin bone indices (uint8 x4), skin weights (uint8 x4, normalised), kit masks (uint8 x8: jersey, shorts, socks, boots, hair, trim, eye white, iris), padding to 4 bytes, and triangle indices (uint16 or uint32).

Tweak the build at the bottom of the script: race mix, muscle, weight, height and proportions are all parameters.
