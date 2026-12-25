# Rosie’s Farm opening cinematic

The 22-second silent cinematic uses the Homegrown Adventures scene plates, the app’s sprite animation frames, the acorn dig glyph, and the tickle particles. It uses the app’s Caprasimo and Patrick Hand fonts. The farm plates share camera registration, so the field can grow around the planted seed while Rosie and her friends move through the same space.

Render from the repository root with Pillow, FFmpeg, and the project’s installed Node dependencies.

```sh
python3 scripts/build_season3_cutscene.py
python3 scripts/build_season3_cutscene.py --frame 8.8 --output /tmp/rosies-farm.png
```

The output is `assets/video/season3_farm_awakening.mp4`. The portrait master is 720 × 1280 at 24 fps, with H.264, 4:2:0 chroma, and the MP4 index before the video data. Use contain fit to keep the title and growing plots in view. All baked-in lettering fits approximately between x70–650 and y145–1080, measured from the upper left of the master.

| Seconds | On-screen text | Visual action |
| --- | --- | --- |
| 0.60–3.70 | After The Feast, one little seed was left. | At dawn, Rosie trots down the barn path toward a sparkling seed. |
| 4.00–7.65 | Rosie found it at dawn and tucked it in the soil. | Rosie stops in surprise, picks up the seed, and drops it into the left plot. |
| 8.00–11.70 | Then came a tickle… and one very big giggle. | Rosie jumps twice. Hearts and sparkles travel from her to the planted seed. |
| 12.00–15.65 | Up came the clover. The whole farm woke up. | Clover fills the first plot. Berry bushes and golden shoots appear as the view widens. |
| 16.00–18.55 | And the valley friends came running. | Biscuit and Pepper run down the path to join Rosie. |
| 18.70–22.00 | SEASON THREE · Rosie’s Farm | The three pigs wave beside the planted field. |
