# Street names

The site checks every house number against the addresses that states, counties and cities keep, because they are the ones who name the streets. The records come from the [Overture Maps](https://docs.overturemaps.org/guides/addresses/) address theme, release 2026-12-16.0: about 126 million US addresses, two thirds of them from the US Department of Transportation's [National Address Database](https://www.transportation.gov/gis/national-address-database).

Addresses are joined into about 5.6 million streets, each with its town, ZIP and the stretches of house numbers along it. They're cut into quarter-degree squares, 110 MB in all, of which a search loads one to four. The files are on the `street-data` branch so this one stays small. A search never sends the address anywhere to look here.

## Where it's thin

Georgia, South Carolina, Pennsylvania, Michigan, Nevada, New Hampshire, Hawaii and parts of New York and Missouri share few records or none. There the Census Bureau finds the house and OpenStreetMap checks the street's name.

## Refreshing it

Overture publishes every month. This takes about ten minutes and 4 GB of disk, and needs `pip install duckdb pyarrow` and a C++ compiler.

```
mkdir -p work && g++ -O2 -o work/squeeze squeeze.cpp
python3 pull.py 2026-12-16.0
for s in $(cat states.txt); do python3 group.py $s; done
python3 pack.py out
```

Then replace the `streets` folder on the `street-data` branch with `out` and run the deploy workflow.

## File format

Gzip around: the length of the words (4 bytes, little endian), the words as JSON (`t` towns, `z` ZIPs, `n` street names with a blank for "same as above", `a` and `b` each street's town and ZIP), then for each street its number of stretches and, for each stretch, the lowest house number, the highest, and where both stand. Numbers are varints, each one the difference from the last, with places in 1/5000 of a degree from the square's corner. `src/services/streets.ts` reads it.

## Credits

National Address Database, public domain. State, county and city records by way of [OpenAddresses](https://openaddresses.io/) and Overture, each under the open terms listed on [Overture's attribution page](https://docs.overturemaps.org/attribution). These ask for credit: Hillsborough and Manatee counties in Florida, DeKalb and Clarke counties in Georgia, Boise in Idaho and Waupaca County in Wisconsin (all CC BY 4.0), New York City, the State of Oregon, MnGeo in Minnesota and MARIS in Mississippi. Records whose terms could be withdrawn or couldn't be confirmed are left out: Allegan, Kent and Muskegon counties in Michigan, and Carson City in Nevada.
