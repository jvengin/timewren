// TimeTrack Ny fane: viser oversigten fra TimeTrack-udvidelsen på Chromes nye
// fane. Siden samler intet, gemmer intet og kalder ingen server.
//
// Oversigten ligger i TimeTrack-udvidelsen (dens newtab.html), og her sættes
// den ind i en ramme. Rammen har TimeTrack-udvidelsens egen oprindelse, så
// den bruger dens lager og dens login; der er ingen anden login, og intet
// deles med denne udvidelse. TimeTrack-udvidelsen tillader det kun for denne
// udvidelse (web_accessible_resources med extension_ids i dens manifest).
//
// Er TimeTrack-udvidelsen ikke installeret, er slået fra eller for gammel,
// kan siden ikke hentes, og her står i stedet en kort besked med et link
// til TimeTrack-udvidelsen i Chrome Web Store (newtab.html).

const MAIN_EXTENSION_ID = "omfnfamlmdfaobhcphdfhcnihcllekof";
const OVERVIEW_URL = `chrome-extension://${MAIN_EXTENSION_ID}/newtab.html`;

async function overviewAvailable() {
  try {
    const response = await fetch(OVERVIEW_URL, { method: "HEAD" });
    return response.ok;
  } catch {
    return false;
  }
}

function translate() {
  document.documentElement.lang = chrome.i18n.getUILanguage();
  for (const element of document.querySelectorAll("[data-i18n]")) {
    element.textContent = chrome.i18n.getMessage(element.dataset.i18n);
  }
}

async function main() {
  translate();
  if (await overviewAvailable()) {
    const frame = document.getElementById("overview");
    frame.title = chrome.i18n.getMessage("frameTitle");
    frame.src = OVERVIEW_URL;
    frame.hidden = false;
    return;
  }
  document.getElementById("missing").hidden = false;
}

void main();
