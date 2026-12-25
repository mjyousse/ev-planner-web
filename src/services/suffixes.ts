/** Street types and their short forms, from the Postal Service's list. The first short form is the usual one. */
const LIST = 'Alley:aly,ally Annex:anx Arcade:arc Avenue:ave,av,aven,avenu,avn Bayou:byu Beach:bch Bend:bnd Bluff:blf Bluffs:blfs Boulevard:blvd,boul,blv,bvd Branch:br,brnch Bridge:brg Brook:brk Burg:bg Bypass:byp Camp:cmp Canyon:cyn,canyn Cape:cpe Causeway:cswy Center:ctr,cntr Circle:cir,circ,crcl Cliff:clf Cliffs:clfs Club:clb Common:cmn Commons:cmns Corner:cor Corners:cors Course:crse Court:ct,crt Courts:cts Cove:cv Creek:crk Crescent:cres,cresc Crest:crst Crossing:xing,crssng,crsg Crossroad:xrd Curve:curv Dale:dl Dam:dm Divide:dv Drive:dr,drv Drives:drs Estate:est Estates:ests Expressway:expy,expwy,exwy Extension:ext Fall:fall Falls:fls Ferry:fry Field:fld Fields:flds Flat:flt Flats:flts Ford:frd Forest:frst Forge:frg Fork:frk Forks:frks Fort:ft Freeway:fwy,frwy Garden:gdn Gardens:gdns Gateway:gtwy Glen:gln Green:grn Grove:grv Harbor:hbr Haven:hvn Heights:hts Highway:hwy,hiway,hiwy Hill:hl Hills:hls Hollow:holw Inlet:inlt Island:is Junction:jct Knoll:knl Knolls:knls Lake:lk Lakes:lks Landing:lndg Lane:ln Light:lgt Loaf:lf Lock:lck Lodge:ldg Manor:mnr Meadow:mdw Meadows:mdws Mill:ml Mills:mls Mission:msn Motorway:mtwy Mount:mt Mountain:mtn Neck:nck Orchard:orch Overpass:opas Parkway:pkwy,pky,pkway,pwky,prkwy Passage:psge Pine:pne Pines:pnes Place:pl Plain:pln Plains:plns Plaza:plz Point:pt Points:pts Port:prt Prairie:pr Ranch:rnch Rapid:rpd Rapids:rpds Rest:rst Ridge:rdg Ridges:rdgs River:riv Road:rd Roads:rds Route:rte Shoal:shl Shoals:shls Shore:shr Shores:shrs Skyway:skwy Spring:spg Springs:spgs Square:sq Station:sta Stravenue:stra Stream:strm Street:st,str,strt Streets:sts Summit:smt Terrace:ter,terr Throughway:trwy Trace:trce Track:trak Trafficway:trfy Trail:trl,tr Trails:trls Trailer:trlr Tunnel:tunl Turnpike:tpke,tpk,turnpk Underpass:upas Union:un Valley:vly Valleys:vlys Viaduct:via View:vw Views:vws Village:vlg Villages:vlgs Ville:vl Vista:vis Walk:wlk Way:wy Ways:wys Well:wl Wells:wls';
/** Types that have no short form. */
const WHOLE = 'loop pass path pike row run spur walk oval mall key isle park circus mews';

/** Any short form to the full word: "blvd" to "Boulevard". */
export const LONG: Record<string, string> = {};
/** Any form to the usual short one, so "Boulevard", "blvd" and "boul" are the same word. */
export const TYPE: Record<string, string> = Object.fromEntries(WHOLE.split(' ').map((w) => [w, w]));
for (const x of LIST.split(' ')) {
  const [long, forms] = x.split(':'), all = forms.split(',');
  for (const f of all) { LONG[f] = long; TYPE[f] = all[0]; }
  TYPE[long.toLowerCase()] = all[0];
}
