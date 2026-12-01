# Richard Spring five-date Landsat comparison

The December 1, 2026 follow-up sampled three additional Landsat 8 scenes at
the original matched coordinates. Of the 14,838 archived pairs, 14,165 passed
the same temperature quality screen on all five dates. The estimates use
exactly that common sample.

| Interval in 2021 | Interior minus reference temperature change | 95% spatial resampling range |
| --- | ---: | ---: |
| July 3 to July 19, pre-fire | +0.13°C | −0.11°C to +0.38°C |
| August 4 to August 29 | +2.33°C | +1.63°C to +2.94°C |
| August 4 to September 21 | +2.52°C | +1.71°C to +3.26°C |

The table uses 37 blocks of 5 km assigned by pair midpoint. Tighter matching
retains 3,752 archived pairs and gives a +1.99°C August contrast. The
comparison describes surface temperature near one incident. Attributing
these changes to subsurface combustion requires independent field
observations and a burned reference sample with no exposed coal.
[Original case and matching method](../../docs/prb/richard-spring-case.md)

## Replay the published data

From the repository root, use Python with NumPy 2.3.5. Choose an output
directory for the replay.

~~~sh
python research/richard-spring-2026-12-01/prb_placebo.py --out prb-replay
~~~

The archived pair table and additional scene values are included. The analysis
checks their SHA-256 values and uses the frozen protocol to regenerate
[prb-results.json](prb-results.json). The [sampling receipt](prb-sampling.json)
records each satellite asset and the exact reader version.

## Refresh the three additional scenes

Retrieval used Python 3.11, NumPy 2.4.3, SciPy 1.17.1, Rasterio 1.4.4,
Shapely 2.2.0, and Matplotlib 3.10.8. It reads the public imagery through
Microsoft Planetary Computer.

~~~sh
python research/richard-spring-2026-12-01/fetch_prb_scenes.py --out refetched
python research/richard-spring-2026-12-01/prb_placebo.py --scenes refetched/prb-extra-scenes.csv --out prb-replay
~~~

USGS Earth Resources Observation and Science Center supplied the Landsat 8
Collection 2 Level-2 data. [USGS dataset](https://doi.org/10.5066/P9OGBGM6)

The archived terrain covariates were produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. [Copernicus DEM attribution](https://doi.org/10.5270/esa-c5d3d65)
