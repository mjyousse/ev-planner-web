/** The page's frame, shared by the site and the private preview. */
export const PAGE = `
<aside class="panel" aria-label="Your trip">
  <header class="top"><b>EV Planner</b><button type="button" class="chip" data-act="options" id="car"></button></header>
  <p id="preview" class="preview" hidden></p>
  <section id="sign" aria-label="Trip summary"></section>
  <ul id="notes"></ul>
  <section id="ways" aria-label="Ways to go"></section>
  <ol id="list" aria-label="Stops in order"></ol>
  <div class="tools">
    <button type="button" data-act="add">Add a stop</button>
    <button type="button" data-act="charger" id="charger" hidden>Chargers on the way</button>
    <button type="button" data-act="shorter" id="shorter" hidden>Put stops in the shortest order</button>
    <button type="button" data-act="back" id="back" hidden>Turn it around</button>
    <button type="button" data-act="new">New trip</button>
  </div>
  <footer class="foot"><button type="button" class="round" data-act="undo" id="undo" aria-label="Undo">{undo}</button><button type="button" class="round" data-act="redo" id="redo" aria-label="Redo">{redo}</button>
    <button type="button" class="round" data-act="options" aria-label="Car and trip options">{tune}</button><button type="button" class="main" data-act="send" id="send" disabled>{phone}Send to phone</button></footer>
  <p class="fine">Prices come from DCFC Tracker each night. Battery use is worked out from published figures, so keep a margin.</p>
</aside>
<main><div id="map" aria-label="Map of the trip"></div><div id="pop" hidden></div><section id="profile" aria-label="Hills and energy of each road" hidden></section><div id="bar" hidden></div></main>`;
