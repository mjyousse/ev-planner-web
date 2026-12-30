# Changelog

## 0.18.2 (2026-12-30)

**Fixed**
- A numbered street could turn into the avenue with the same number, so 75 9th Avenue in New York came up as 9th Street. It happened to 41 of the 1,791 numbered addresses tried, and to none of them now.
- When part of the street list doesn't load, the site leaves the name alone instead of checking it against half a list.

## 0.18.1 (2026-12-30)

- Town names are cleaned up. Some counties wrote a code or a post office branch where the town goes, so an Atlanta address said "Atl" and a Phoenix one "Sunnyslope". About 400 of those are put right across the country.

**Fixed**
- When you change where the trip starts or ends, the sign no longer shows the old trip's miles and battery under the new name while it plans.

## 0.18.0 (2026-12-30)

**Street names in the states that share few records**
- The site now carries 2.3 million more street names, for places where the state or county doesn't share its address records. That covers Georgia, South Carolina, Pennsylvania, Michigan, Nevada, New Hampshire, Hawaii and parts of New York and Missouri, and gaps in every other state.
- An address there is checked against the roads right around the house. A Road that is really a Street gets put right, and that no longer depends on another service answering.
- A name only changes when the house stands right by that road, so a court around the corner no longer takes over. East, west and the like stay in the address.

## 0.17.1 (2026-12-30)

**Colors on the blue sign**
- Each kind of fact has its own color now, so the sign isn't all white. The drive's distance and time are sky blue, charging is gold and the battery is green. White is kept for where you're going and when you get there.
- The sign shows how long you'll spend charging, not only how many times.
- Tolls and the cost of the whole trip are on a line of their own.

## 0.17.0 (2026-12-28)

**A new font**
- The whole site is set in Outfit now, a clean, round font. Before, it mixed road sign letters with whatever font your computer uses, so it looked different on every device.
- Bold has one job now: the app's name and where you're going. Stop names, key numbers and the choice you've picked are medium, and buttons and details are regular.
- Street and town names on the map itself keep their own font.

## 0.16.2 (2026-12-28)

- The Voyamp logo now shows next to the name at the top of the page, and the name is bigger.

## 0.16.1 (2026-12-28)

**New icon**
- The browser tab and the home screen icon are now a road to the horizon with a gold bolt down the middle.

## 0.16.0 (2026-12-28)

**Satellite view**
- Switch between Map and Satellite at the top right of the map. It remembers your choice.
- Town names, road numbers and state lines stay on top of the pictures, and every road of the trip gets a white edge so it stands out. In the dark theme the pictures are dimmed. Hills, tolls, chargers and dragging work the same.
- Zoom in on a charger to see the parking lot. The close-up pictures can take up to half a minute to load, so a softer one shows first.
- The pictures come from the US Geological Survey and the USDA. They cover the US, and some are a few years old. Canada and Mexico only show from far away.

**Fixed**
- When your computer switched between light and dark while the page was open, the route could disappear from the map. It stays now.

## 0.15.1 (2026-12-28)

**The planner is called Voyamp now**
- The new name shows on the page, in the browser tab and under the icon when you add it to your home screen. If you added it before, remove it and add it again to see the new name.
- The web address stays the same. Your trips, your car and your settings stay as they were.

## 0.15.0 (2026-12-27)

**Your exact car, from 1,309 versions**
- The car list went from 17 to 1,309 versions, model years 2017 to 2027, from 33 makes. Each year, trim, drive and wheel size with its own EPA rating is its own pick. The Model Y alone has 26.
- Search with any words, like "2024 model y awd", or go make, model, year, version.
- Each car starts from its EPA rating, and shows its MPGe and rated range. Battery size and charging speed are estimates, and say so.
- Choose what plans start from: the EPA figure, or your own number, typed in miles per kWh or kWh per 100 km. It's kept for each car, says how far it is from the EPA figure, and stays saved when you switch back.
- Cars from 2024 and earlier start with the plug they came with. 2025 and later start with NACS.
- The car you had stays picked, with your port and adapters. The EV9 GT-Line AWD, Ioniq 5 AWD 2025 and Model Y Premium AWD 2026 now use their EPA figures, so their plans change by a few percent.
- Missing for now: a 2026 Ioniq 6, Audi Q6 and A6, because no EPA rating for them turned up. Pick the 2025 one.

## 0.14.0 (2026-12-27)

**Every road from the side**
- Under the map, each road is drawn end to end: the ground with its climbs and drops in color, and below it a bar for the energy every stretch takes. Bars that hang down in green are where the car gets energy back.
- All the roads share one scale, so you can compare them at a glance. Each one says its miles, time, cost, total energy and miles per kWh. Click one to take it.
- Point at a spot to read its mile, height, slope and energy use, and to see where it is on the map. The gold marks are your charging stops.
- Hide it with one click, and it stays hidden until you bring it back. On a phone, these take the place of the list of roads.

## 0.13.0 (2026-12-27)

**Hills along the whole road**
- The road on the map has a stripe down its middle where it climbs or drops: orange and red going up, light and dark green going down. Flat road has none. It gets more detailed as you zoom in.
- Up to four small signs mark the hardest hills, like "5%" with an arrow up or down.
- The panel says how many feet the road goes up and down in all, and the steepest part. Each leg in the list has its own.
- Shorter trips use a finer height map, which matters most in the mountains.

**Efficient, beside Cheapest and Fastest**
- Efficient picks the road that uses the least energy: flatter, slower, shorter, or some of each. It says how much energy it saves and how much longer it takes.
- It never takes more than a fifth longer than the fastest road (or ten minutes on a short trip), and it has to save at least 3%.
- It also looks for a road without highways, which the usual choices never include.
- All three are there before you plan too, and each shows its own price and time after.
- Options has "Start each trip with", for the choice you want first.
- The free road service doesn't know traffic, lights or stop signs, so Efficient goes by speed limits, hills and weather.

## 0.12.1 (2026-12-27)

- Two Superchargers in California, East Palo Alto and San Mateo Park Place, say "not confirmed" for other cars, because the listing and the prices disagree.

## 0.12.0 (2026-12-27)

**Superchargers that take your car**
- Superchargers that only charge Teslas are gone for every other car: from planned stops, from "Chargers on the way" and from the map. There are about 900 of them, including fast ones like Round Rock and FM 969 in Austin.
- The site knows from Tesla's two prices in the nightly list. A Supercharger with a price for other brands takes them, and one with only a Tesla price doesn't.
- A stop at a Supercharger that takes your car says so, and that you start the charge in the Tesla app.
- If a trip already had a Tesla-only charger you picked, it's left out and the site says why.

**The right price for each car**
- Other brands see Tesla's price for other brands, or the member price if you pay for the membership.
- A Tesla always sees the Tesla price. The membership switch is hidden for a Tesla, because it doesn't need one.

## 0.11.1 (2026-12-26)

**Easier to compare roads on the map**
- Every road has its miles and time beside it, in larger type. The one you're on is navy with white text, the others are white. Click one to switch.
- The labels keep off the stop numbers, the other roads and each other, and find a new spot when you move the map.
- On trips with more than four charges, the stop numbers are small while the whole trip is on screen and grow as you zoom in.
- The button that shows the whole trip fits every road, not only yours.
- On a phone, the blue sign is shorter, so more of the plan shows under the map.

## 0.11.0 (2026-12-26)

**Chargers by speed**
- Pick how fast a charger has to be, right under Avoid: any, 50, 150, 250 or 350 kW and up, the same choices the phone apps are getting. The planned stops and the chargers on the map follow it.
- "Chargers on the way" lists every one along your road in the order you pass them, with its kW, plugs, price and stalls. Filter the list by speed, or by town, network or name, and pick one to charge there.
- When your road can't do it at that speed, it looks for another road that can. If that one takes far longer or doesn't exist, it goes one choice slower at a time until one works, and says so.
- A charger that doesn't list its power never counts as fast. Its number is the network's usual one, with a ~ in front.
- A charger you pick says "Your pick" and stays in the trip, however slow it is. "Don't stop here" takes it out. If the trip can't charge there, it's left out and the page says which one.
- Zoomed in, the map writes each charger's kW next to it. Click one and it also says when your car takes less than the site gives, like the EV9 at Tesla's 250 kW sites.
- The speed goes along when you share a trip by link.

**Fixed**
- Changing your networks, price limit or skipped chargers now looks for the best charger road again, instead of keeping the one found before.
- A price limit that leaves no way through is given up before your networks are, and it says so.
- A road that stops where you picked always goes ahead of one that can't.

## 0.10.0 (2026-12-25)

**Official street names**
- Address search now goes by the records of the states, counties and cities that name the streets, about 126 million addresses. Some streets used to come up under the wrong name, a Street as a Road for example, because the Census Bureau's list has them wrong.
- Results show sooner and with less typing. A house number and the first few letters of the street are enough near any place in your trip or recent searches.
- Newer neighborhoods come up, along with streets typed with the wrong type or one letter off.
- When a number can't be found in the town you typed, the street or the town comes up and says so, instead of a house somewhere else.
- Street types are written out: Street, Avenue, Boulevard.
- Addresses already saved in your trip and recent searches are checked and put right.
- Where a state shares no records, the Census Bureau finds the house and OpenStreetMap checks the name.
- The street list is part of the site, so most address searches no longer go to anyone else.

## 0.9.0 (2026-12-25)

**Blue and gold**
- New colors in light and dark, the same ones the iPhone and Android apps are moving to. Each color has one job: navy signs, a blue road, gold for charging, purple for tolls and red for warnings.
- The trip bar shows driving in blue and charging in gold.
- The map underneath is cooler and grayer, so gold always means a charging stop and not a freeway.
- The site's icon matches.

## 0.8.2 (2026-12-25)

**Comparing roads**
- Total distance and total time are the first two figures on the green sign.
- Every road in the list shows its miles, time and cost, and how much each differs from the one you're on.
- Other roads on the map carry a label with their miles and time. Click the label or the gray line to switch to that road.
- While you drag the road or a pin, it shows the extra miles, time and cost next to your cursor, and the road as it was stays on the map.
- After you drag, your road is listed next to the suggested ones, and the sign says how much longer or shorter it is. Switch back and forth without planning again.

## 0.8.1 (2026-12-25)

**Avoid tolls, highways and ferries**
- Fixed an error on long trips. The free service that finds these roads refuses anything over about 930 miles in a straight line, so Austin to Chicago or New York failed. Longer trips are now worked out in pieces and joined.
- Trips with many stops no longer run into the service's limit on places.
- When the service is busy it tries again, and if it still can't answer you get the usual road with a note instead of an error.
- When one part of a trip has no road without tolls, only that part uses the usual road, and it says so.
- Toll lookup on very long trips no longer runs past the same limit.

**Long trips**
- Coast to coast trips no longer stop with "chargers are too far apart" when there is a way. It now learns the real road miles between chargers and looks again, leaving more battery for hills and cold.

## 0.8.0 (2026-12-25)

**Addresses**
- Street addresses autofill with their exact number, from the US Census Bureau's address finder. The open map used before is missing many of them.
- 17,000 US towns are built into the site, so they show at once, with state letters like "santa fe nm" and small typos allowed.
- An address without a town is looked up around your trip.
- The place search no longer cuts out after fast typing. Pressing Enter searches wider, and picks the first match as soon as it arrives.

**Avoid tolls, highways and ferries**
- These now really avoid them. Before, New York to Philadelphia still used 38 miles of toll road with tolls off.
- When the last few miles would take hours to skip, like the tunnels into Manhattan, it says so.
- It says what's left of whatever you avoid. The choice also goes along in a shared link.

**Toll prices**
- Estimated tolls in the trip total, worked out from published rates for toll roads, bridges and tunnels. They're labeled as estimates.
- Tolls count when it picks the cheapest road.
- An option for whether you have a toll tag, since bills by mail cost more.

**Cars**
- 2026 Tesla Model Y Premium AWD (Juniper).
- The options show what each car uses at 70 mph.

**Chargers**
- Skips service plazas on the other side of the road, like a westbound one when you're driving east.

## 0.7.0 (2026-12-24)

The planner is now something you drag into shape, with the phone apps' 0.6.1 planning behind it.

**Drag and drop**
- Pull the road on the map to go through somewhere else, move any place, or drag a charging sign onto another charger.
- Drag stops in the list to reorder them, with the change in time and cost shown while you hold it. Arrow keys work too.
- A trip bar shows the whole day to scale: driving, charging, stays and night. Pull the end of a charge to make it longer or shorter.
- Undo, redo, turn the trip around, and put stops in the shortest order.
- Overnight stays and charging at your own stops.

**Smarter planning**
- Stations and prices come from the nightly DCFC Tracker feed instead of NREL and typical rates, with a warning when the prices are old.
- Cheapest and Fastest side by side, with what the cheaper one saves and what it costs in time.
- Compares up to three roads and adds one that goes by the best chargers.
- Skips dealers and Tesla sites that don't take your car, and prefers sites with four stalls or more.
- Says when an adapter would open a way through, or how far the car gets.
- A trip that comes back the same road can use the same chargers again.
- Toll stretches in purple with their miles, and how much longer it takes to avoid them. Toll prices aren't shown, since no free source has them.
- Avoid tolls, highways and ferries.

**Getting it to the car**
- A code to scan for Apple Maps, Google Maps or this page, with every charging stop in it.

**Look**
- A highway sign for the trip, light and dark, built for a computer and for a phone.

**Changed or gone**
- No Mapbox and no key in the page. That also drops live traffic and the turn by turn list from 0.4.0.
- The car's numbers can't be edited any more, apart from energy use, port and adapters.
- Hills come from terrain tiles, and speeds from the road service, so plans need far fewer requests.

## 0.4.0 — 2026-10-13

- Routing uses Mapbox Directions (driving-traffic) when a Mapbox token is configured, with OSRM as the fallback.
- Live traffic: route colored by congestion (new default "Live traffic" option) and drive time with current traffic versus a typical day.
- Turn-by-turn step list with lane guidance for the selected route.
- Map uses Mapbox Streets/Dark styles with Mapbox routing, as Mapbox's terms require.
- Routes are cached for 5 minutes so live re-plans after a settings or battery change don't spend extra API calls.

## 0.3.0 — 2026-10-13

- Stops slider from Fewest stops to Fastest arrival, plus Most efficient. Cheapest and Balanced are gone; old settings fall back to Fastest.
- Charger filters: networks, max $/kWh and minimum kW. If no route fits, limits are relaxed one at a time (price, then speed, then both, then networks) and the trip says what changed.
- Home and Work shortcuts, recent destinations and saved trips, stored in the browser.
- Share link: copies a URL that opens and plans the same trip.
- Live re-plan when battery targets or planning settings change.
- Elevation profile for the planned route.
- 13 more vehicles with charging curves. EV9 shows 99.8 kWh gross / 96 kWh usable; planning uses usable.
- Faster first load: map library split into its own chunk and early connections to the map, search and routing hosts.

## 0.2.0 — 2026-10-13

- Route preference (Fastest, Balanced, Cheapest, Most efficient) replaces the value-of-time field. Most efficient picks the route that uses the least energy after hills, wind, temperature and speed.
- Up to three OSRM routes are planned side by side with time, distance, cost, energy and arrival battery; pick one to switch.
- Arrival battery shown as a range across routes, or ±10% energy with one route.
- Average energy use for the trip; click to switch between mi/kWh, kWh/100 mi, Wh/mi, km/kWh and kWh/100 km.
- Click Cost to see how each stop's cost is calculated.
- Units: miles or kilometers, and °F or °C.

## 0.1.0 — 2026-10-13

First tracked release.

- Web trip planner for EVs with charging stops chosen by price, charging speed and arrival battery.
- Energy model using elevation, speed limits, and wind and temperature forecasts.
- Per-station prices from the EV Price Feed, including fees and time-of-day rates; Tesla-only sites excluded.
- "Price updated · Refreshed" dates for each stop and the feed's last refresh time.
- One-click hand-off of the whole trip to Google Maps.
- Version shown in the footer.
