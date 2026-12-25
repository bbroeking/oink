# Farm illustrations

The [farm sprite sheet](../../assets/images/farm/farm-sprites.png) is a single transparent image from ChatGPT’s built-in image generator. The farm scene uses the [clean Homegrown Adventures painting](../../assets/concepts/homegrown-adventures/01-starting-barn-clean-scene-plate.png) without changes. The Clover Seed, Lunch and Moonberry basket come from [Homegrown Adventures](../assets/homegrown-adventures). Their runtime copies live in [the farm art directory](../../assets/images/farm) because Metro skips the concept and documentation directories.

The references for the sprite sheet were the clean farm painting, the [Puddle Duckling](../../assets/rive/card-packs/art/puddle_duckling.png) and the [Lantern Rabbit](../../assets/images/trading-cards/base-set-art/040-lantern-rabbit-v1.png). The following is the original prompt.

```text
Use case: style-transfer. Edit the supplied Rosie's Farm art into one production game sprite atlas PNG. Image 1 is the farm scene to adapt. Preserve the warm painterly gouache texture, soft ink silhouettes, earthy palette, sunny light from upper left and slightly raised camera angle. Images 2 and 3 show the paint and character design for the helper animals. Remove all scenery, sky and background. Recompose as one perfectly SQUARE, transparent 3 by 3 sprite sheet with nine separate, fully isolated spot illustrations. Equal size square cells. No lines, tiles, dividers, text or borders. Center each object within its own cell with a generous clear margin of at least 10% on EACH side in that cell. Keep all nine objects separate, readable as icons at 60 pixels. Ground plane can only include a few tiny blades touching the feet. No white outlines, no floating particles, no floor, no background swatches.
TOP ROW from left to right: (1) one happy golden baby duckling facing right, round and plump, orange feet, warm dark brown eyes; (2) one seated plump honey brown bunny facing slightly left, tall expressive ears, cream belly, matching duckling style, no accessories; (3) short round willow harvest trug full of dark rich compost with two green leaves and a little trowel stuck in it.
MIDDLE ROW: (4) miniature glass greenhouse shed, soft sky blue panes with cream wood frame, terracotta pots full of leafy seedlings inside; (5) little rustic flour windmill, pale stone round tower, red shingled conical roof and four large wooden windmill blades; (6) little arched handmade wooden footbridge with two low railings, three quarter view.
BOTTOM ROW: (7) growing crop, a broad squat cluster of 5 fresh small two-leaf green sprouts seen at a 40 degree overhead angle, no soil or container; (8) ripe clover crop, dense low roughly square cushion of vivid green clover leaves dotted with little white clover blossoms seen at a 40 degree overhead angle, no soil, no container; (9) ripe moonberry crop, stout, low rounded leafy green bush covered with oversize rich indigo blueberries seen from 40 degrees above. No soil, no containers in bottom row. Each item stands alone on true transparent alpha and stays within its own invisible cell. No lettering or numbering anywhere.
```

## County Fair

ChatGPT’s built-in image generator adapted the [founder’s ribbon](../../assets/images/hats/beta_founder_ribbon.png) into [three Fair ribbons](../../assets/images/farm/fair-ribbons.png). The transparent strip has three 724-pixel square cells. The Fair shows this week’s award. A ribbon on the farm or a visitor’s postcard shows the player’s best award.

```text
Use case: precise-object-edit. Turn the supplied pig-nose award into one wide landscape transparent PNG sprite strip for Rosie’s Farm County Fair. Exactly three equal square cells in a single horizontal row (3:1 aspect ratio). Each medal centered in its third of the canvas with clear margins on all sides. Preserve the approved storybook drawing: a big scalloped pleated rosette with dark chocolate outlines, two notched ribbon tails and a little raised peach pink oval pig snout, two dark oval nostrils, at the center. The three rosettes should have matching silhouettes, scale, spacing, simple readable forms and upright 2D front view. Repaint the ruffles, round bezel and tails of the first medal in cornflower and deep royal BLUE. Repaint the second medal in bright cool pewter SILVER with pearly highlights and gray-blue folds. Repaint the third medal in rich sunflower GOLD with honey highlights and ochre folds. Keep the coral pink pig snout on all three. Soft ink and hand-painted paper texture. No lettering or numerals. They float independently on a completely transparent background, no ground, backdrop, shadows, dividers, text or extra elements. Every tail and every pleat fully in frame. Leave a clear transparent gutter between each large rosette.
```

## Equipped scenery

The transparent [soil bed](../../assets/images/farm/bed.png) comes from the [Homegrown Adventures empty patch](../assets/homegrown-adventures/patch-empty.webp). ChatGPT’s built-in image generator isolated the soil. The existing [Barn entrance](../../components/BarnStructure.tsx) and the two beds sit over the player’s equipped background.

```text
Use case: background-removal. Preserve the original painted Rosie's Farm game sprite shown in this small reference, at production quality. Isolate ONE empty plot of tilled soil on real transparent alpha for placement on top of any outdoor scenery. Keep the chocolate brown loam, the tiny warm stones and its softly rounded rectangular shape, the overhead storybook gouache texture, slightly deeper outside edges. A few small blades of grass touching the perimeter are fine. Remove the entire grassy lawn beyond the plot. There must be no rectangular background and no solid surround. Keep a clear transparent gutter of about 6 percent on every side, including the near edge. View from the same angle as the original, looking down. Center the single garden bed and make the plot just a little wider than tall, like the supplied image. Empty dark brown soil only, suitable for planting. No crop, seed, sprouts, text, borders, tools, flowers, people, fences, sky, or additional tiles.
```

## Fair guests

ChatGPT used the [farm sheet](../../assets/images/farm/farm-sprites.png) as the reference for the [nine guests](../../assets/images/farm/fair-guests.png). The transparent sheet measures 1,254 pixels on each side. Each row follows the order in which guests arrive.

| Meal | Left | Center | Right |
| --- | --- | --- | --- |
| Clover picnic | Pip | Hazel | Moss |
| Moonberry tart | Luna | Fern | Bramble |
| Fair tray | Dot | Ash | Maple |

```text
Use case: style-transfer for a shipped mobile game. Edit the supplied transparent farm atlas into a matching companion atlas for Rosie's County Fair. KEEP the original's sunny, tender golden-hour light from upper left, the rich soft edges and gouache brush detail of the baby duck and rabbit, big expressive chestnut eyes with catchlights, and the EXACT regular 3 x 3 square-grid layout on a fully transparent square canvas. REPLACE ALL nine objects with nine different friendly little woodland animal visitors from the same picture book, all full bodies, seated or standing in a gentle natural pose, alert and curious, turned slightly toward the viewer, smiling. Exactly ONE adorable character centered WITHIN EACH equal square cell, chest height consistent, silhouettes simple enough to work at 42px. Strict transparent margin of at least 8% on all four sides inside each cell. Keep tails, feet, ears INSIDE their respective cell. Each creature occupies 78–82% of its square. No scene, shadows on ground, floor, patch of grass, extra accessories, outlines around the cell, halos, lettering or dividers. Retain true transparent alpha everywhere beyond the nine animals.
Top row, left to right: 1. A plump cinnamon-brown FIELD MOUSE with oversized rounded pink-lined ears, two tiny front paws held together and a fine curling tail; 2. a rusty red SQUIRREL with a thick swept plume tail and creamy chest gently holding a single acorn; 3. a round, pudgy green TORTOISE on four feet with a warm gold-and-olive domed patterned shell.
Middle row, left to right: 4. a snowy grey baby BARN OWL, ivory heart-shaped face, huge chocolate eyes, two small wings tucked in; 5. a bright spring-green FROG with golden belly, pink cheeks and splayed front feet, friendly closed smile; 6. a small round HEDGEHOG with honey cream face, short warm chocolate spines and a round button nose pointing upward.
Bottom row, left to right: 7. a warm caramel spotted baby DEER fawn lying with its long legs tucked under and ears up, no antlers; 8. a friendly graphite grey and white European BADGER cub with clear black eye stripes and short round ears, like a badger not a raccoon; 9. a copper-red baby FOX with black feet, big pointy ears and a white-tipped bushy tail curled around its front paws.
Only nine tiny paintings, no text, all background and gutters fully transparent. Match the original watercolor children's book quality.
```
