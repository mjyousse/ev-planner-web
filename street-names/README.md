# Street names

The site checks every house number against the addresses that states, counties and cities keep, because they are the ones who name the streets. The records come from the [Overture Maps](https://docs.overturemaps.org/guides/addresses/) address theme, release 2026-12-16.0: about 126 million US addresses, two thirds of them from the US Department of Transportation's [National Address Database](https://www.transportation.gov/gis/national-address-database).

Addresses are joined into about 5.6 million streets, each with its town, ZIP and the stretches of house numbers along it. They're cut into quarter-degree squares, 110 MB in all, of which a search loads one to four. The files are on the `street-data` branch so this one stays small. A search never sends the address anywhere to look here.

Some counties put a code or a post office branch where the town goes, like "Atl" for Atlanta. `towns.mjs` puts those right, and leaves a town blank where the record only gives a county. The site then shows the closest town.

## Where it's thin

Georgia, South Carolina, Pennsylvania, Michigan, Nevada, New Hampshire, Hawaii and parts of New York and Missouri share few records or none. There the Census Bureau finds the house, and a second list checks the street's name.

That list is in `roads`, next to `streets`: about 2.3 million named roads from OpenStreetMap by way of Overture's transportation theme, 29 MB, in the same squares and the same file format. It covers the whole country but holds only the streets that `streets` doesn't have within about 1 km. A road has no houses on record, so each stretch in it is house number 0 to 0. That gives the road a place every 200 meters or so and never answers for an address. Its towns and ZIPs are blank.

Tried on 8,445 business addresses in those nine states that aren't on record: the list knew the street for 95% of them. It agreed with 99% of the ones it knew, and most of the rest are businesses that write their own street another way. When the type was made wrong on purpose, it put 87% right and left the others as they were.

## Refreshing it

Overture publishes every month. This takes about ten minutes and 4 GB of disk, and needs `pip install duckdb pyarrow` and a C++ compiler.

```
mkdir -p work && g++ -O2 -o work/squeeze squeeze.cpp
python3 pull.py 2026-12-16.0
for s in $(cat states.txt); do python3 group.py $s; done
python3 pack.py out
node towns.mjs out ../public/towns.json
```

Then replace the `streets` folder on the `street-data` branch with `out`. The roads come next, in about five minutes:

```
python3 roads.py 2026-12-16.0
npx esbuild roads.ts --bundle --platform=node --format=esm --outfile=work/roads.mjs
for i in 0 1 2 3; do node work/roads.mjs $i work/roads.tsv out ../public/towns.json roads & done; wait
```

Replace `roads` on the same branch and run the deploy workflow.

## File format

A square is `streets/<row>/<col>.bin`, where row is `floor(latitude * 4)` and col is `-floor(longitude * 4)`. Downtown Austin at 30.2672, -97.7431 is `streets/121/391.bin`, about 150 KB with 7,070 streets, from "A W Grimes Boulevard" to "Zydeco Drive". A square with nothing on record has no file, so a 404 means no streets and not a failure.

The file is gzipped. Unpacked, it holds:

1. Four bytes, little endian: the length in bytes of the JSON that follows.
2. The JSON, in UTF-8. `t` is the towns, each "Austin|TX". `z` is the ZIPs. `n` is every street's name in one string, one a line, where a blank line means the same name as the line above. `a` and `b` give each street's place in `t` and `z`.
3. The house numbers, street by street in the order of `n`, all as varints: seven bits a byte, lowest first, with the high bit set when another byte follows.

Each street starts with its number of stretches. A stretch is the lowest house number, less the highest of the stretch before it (0 for the first), then the highest less the lowest, then where the lowest stands as north and east. When the highest is above the lowest, where the highest stands follows the same way. When they're equal nothing follows, and both stand in the same place.

Each north and east is the move from the last place given on that street, starting from the square's southwest corner (`row / 4`, `-col / 4`) and counting in 1/5000 of a degree. They can be negative, so they're zigzagged: an even `v` is `v / 2` and an odd one is `-(v + 1) / 2`. The house number and the place both start over with each street.

A house whose number falls inside a stretch stands that far along the line between its ends. `readSquare` and `houseOn` in `src/services/streets.ts` do all of this.

## Using it in another app

The squares are at `https://mjyousse.github.io/ev-planner-web/streets/<row>/<col>.bin`. They need no key and have no limit of their own beyond GitHub Pages' soft 100 GB a month. GitHub Pages isn't meant for running a paid product, so before the apps are sold the folder should move to other hosting. Keep the address in one place in the code. The `.bin` is the gzip itself and isn't announced as compressed, so the app has to unpack it. Keep squares on the device and ask again after a month or so. If one won't load, show the address as it was found and carry on with the squares that did.

There are three ways to use it, and all are in `src/services/streets.ts`:

`check` puts right the name of an address that another search found. Split the street into its name, type and direction ("S Wacker Dr" is wacker, dr, s), look at streets within 1 km with the same name, and take the best: first the one that has the house number within 2 km, then the same type, the same direction, and the closest. Its name, town and ZIP replace the ones that were found. If the record's name has no type, keep the one that was found. With no such street nearby, the record can't say, so leave the address alone. Skip a numbered street of another type, "First" to "Twelfth" included: 29th Avenue says nothing about 29th Street, even when only the avenue has that house number.

`find` answers what is being typed once there's a number and the start of a street. It looks 12 km around each place given, then 30 km if nothing fits. A wrong type or direction still matches but ranks lower. A numbered street with another type doesn't match, because 29th Street and 29th Avenue are different roads. When a town was typed, a street with the wrong type in the next town over doesn't count.

`road` is for an address that `check` doesn't know. Ask it only once every square `check` needed was read, since `roads` leaves out what's in `streets`. It takes the squares in `roads` and goes by what's within 1 km (`settle`). If a road there already has that name, type and direction, the address is right. If one has the name and type, leave the address alone. If only another type is there and the road passes within 250 meters of the house, take its name, and keep a direction it leaves off. Never change the type of a numbered street.

All of them compare short forms as equal, "St" with "Street", from the Postal Service's list in `src/services/suffixes.ts`. Two things to know about the towns: ones that start with "Unincorporated" or end in "County" aren't names to show, and New York City's are neighborhoods, so the site shows the borough by ZIP instead (`BOROUGH`).

These are the site's own answers, for another app's tests. Places are latitude, longitude.

| Asked | Around | Answer | Stands at |
| --- | --- | --- | --- |
| find 1100, "congr" | 30.2672, -97.7431 | 1100 Congress Avenue, Austin, TX 78701 | 30.27315, -97.74127 |
| find 1100, "congress st" | 30.2672, -97.7431 | 1100 Congress Avenue, Austin, TX 78701 | 30.27315, -97.74127 |
| find 233, "wacker" | 41.8781, -87.6298 | 233 South Wacker Drive, Chicago, IL 60606 | 41.87862, -87.63713 |
| find 11, "wall st" | 40.7128, -74.006 (New York, NY) | 11 Wall Street, New York, NY 10005 | 40.70698, -74.01151 |
| find 999999, "congress" | 30.2672, -97.7431 | nothing | |
| check "1100 Congress St" | 30.2747, -97.7404 | 1100 Congress Avenue, Austin, TX 78701 | 30.27315, -97.74127 |
| check "233 S Wacker Rd" | 41.8789, -87.6359 | 233 South Wacker Drive, Chicago, IL 60606 | 41.87862, -87.63713 |
| check "1100 Notastreet Rd" | 30.2747, -97.7404 | nothing | |

An app that shows these names also has to show the credits below, for instance on its About screen.

## Credits

The files in `roads` are © OpenStreetMap contributors, under the [Open Database License](https://www.openstreetmap.org/copyright). An app that uses them has to say so, and anyone who changes them and passes them on has to share the changed list the same way. They're kept apart from `streets` for that reason.

The files in `streets`: National Address Database, public domain. State, county and city records by way of [OpenAddresses](https://openaddresses.io/) and Overture, each under the open terms listed on [Overture's attribution page](https://docs.overturemaps.org/attribution). These ask for credit: Hillsborough and Manatee counties in Florida, DeKalb and Clarke counties in Georgia, Boise in Idaho and Waupaca County in Wisconsin (all CC BY 4.0), New York City, the State of Oregon, MnGeo in Minnesota and MARIS in Mississippi. Records whose terms could be withdrawn or couldn't be confirmed are left out: Allegan, Kent and Muskegon counties in Michigan, and Carson City in Nevada.
