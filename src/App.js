// VochtVrij Intake & Advies – v5 (intake compleet)
// - Alle intakevelden: klant, gebouw, symptomen, metingen, context, oppervlaktes, budget, veiligheid, notities
// - Offline opslag (PouchDB) + optionele online sync (CouchDB/Cloudant via REACT_APP_REMOTE_DB)
// - Dossierbeheer: nieuw, opslaan/bijwerken, opslaan als nieuw, openen uit lijst
// - Basisanalyse (condensatie, optrekkend, doorslaand, kelder, lekkage) + PDF rapport/offerte
// - PDF export (jsPDF + autoTable) – moderne imports (oplossing A)

import React, { useEffect, useMemo, useState } from 'react';
import PouchDB from 'pouchdb-browser';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import './App.css';

const localDB = new PouchDB('vochtvrij-intakes');
const remoteURL = process.env.REACT_APP_REMOTE_DB || '';
const remoteDB = remoteURL ? new PouchDB(remoteURL) : null;

// ---------- UI helpers ----------
const Row = ({ children, gap = 8 }) => (
  <div style={{ display: 'grid', gap, gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', alignItems: 'center' }}>
    {children}
  </div>
);
const Label = ({ title, children }) => (
  <label style={{ display: 'grid', gap: 6 }}>
    <span style={{ fontSize: 13, color: '#374151' }}>{title}</span>
    {children}
  </label>
);
const Input = (props) => <input {...props} style={{ padding: 8, borderRadius: 6, border: '1px solid #d1d5db' }} />;
const NumberInput = (props) => <input type="number" step="any" {...props} style={{ padding: 8, borderRadius: 6, border: '1px solid #d1d5db' }} />;
const Select = ({ options, ...rest }) => (
  <select {...rest} style={{ padding: 8, borderRadius: 6, border: '1px solid #d1d5db' }}>
    {options.map((o) => (
      <option key={o.value ?? o} value={o.value ?? o}>
        {o.label ?? o}
      </option>
    ))}
  </select>
);
const Toggle = ({ value, onChange }) => (
  <button
    type="button"
    onClick={() => onChange(!value)}
    style={{
      padding: '6px 10px',
      borderRadius: 20,
      border: '1px solid',
      borderColor: value ? '#059669' : '#d1d5db',
      background: value ? '#059669' : '#f3f4f6',
      color: value ? 'white' : '#111827',
      cursor: 'pointer',
    }}
  >
    {value ? 'Ja' : 'Nee'}
  </button>
);

// ---------- Defaults ----------
const defaultDossier = {
  _id: undefined,
  _rev: undefined,
  datum: new Date().toISOString(),
  klant: { naam: '', email: '', telefoon: '', adres: '', gemeente: '' },

  gebouw: {
    bouwjaar: '',
    type: 'woning',
    kelder: true,
    spouw: true,
    dpcAanwezig: false,
    ventilatie: 'onbekend', // slecht/voldoende/goed/mechanisch/onbekend
  },

  symptomen: {
    vochtplekken: false,
    schimmel: false,
    condensOpRamen: false,
    afbladderendeVerf: false,
    zoutuitbloei: false,
    mufGeur: false,
    natteVloer: false,
    natteKimmen: false,
    lekNaRegen: false,
    plafondvlekken: false,
    lokalePlekBijSanitair: false,
  },

  metingen: {
    rhBinnen: 55,
    tempBinnen: 20,
    tempOppervlak: 16,
    co2: 900,
    vochtmeterMuurVoet: 80,
    vochtmeterMuurHoogte: 40,
    zoutTest: 'onbekend', // nitraat/chloride/negatief/onbekend
    grondwaterdruk: 'onbekend', // laag/middel/hoog/onbekend
  },

  context: {
    verergertBijRegen: false,
    seizoensgebonden: 'onbekend', // winter/zomer/geen/onbekend
    recenteWerken: '',
    dakgootProblemen: false,
    leidingwerkInDeBuurt: false,
  },

  oppervlak: {
    m2MuurBehandelen: 20,
    lmKimnaad: 10,
    m2Kelderwand: 0,
    m2Vloer: 0,
  },

  budget: { max: 'onbekend', prioriteit: 'oorzaak eerst' },
  veiligheid: { asbestVerdacht: false, zwamVerdacht: false },
  notities: '',
};

// Ruwe prijzen voor raming (aanpasbaar in UI)
const defaultPrijzen = {
  injectiePerM: 90,
  renovatiePleisterPerM2: 45,
  hydrofugePerM2: 18,
  kelderTankingPerM2: 95,
  kimnaadPerLm: 45,
  uurloon: 55,
};

// ---------- Analyse ----------
function analyse(d) {
  const { symptomen, metingen, context, gebouw } = d;
  const adviezen = [];
  const vermoedens = [];

  // Dauwpunt-risico (ruw)
  const a = 17.27,
    b = 237.7;
  const alpha = (a * metingen.tempBinnen) / (b + metingen.tempBinnen) + Math.log((metingen.rhBinnen || 1) / 100);
  const dauwpunt = (b * alpha) / (a - alpha);
  const dewPointRisk = metingen.tempOppervlak <= dauwpunt + 1;

  const slechteVentilatie = metingen.co2 > 1200 || gebouw.ventilatie === 'slecht' || gebouw.ventilatie === 'onbekend';
  const conditiesCondens =
    (metingen.rhBinnen >= 60 || dewPointRisk || symptomen.condensOpRamen || symptomen.schimmel || symptomen.mufGeur) &&
    slechteVentilatie;

  if (conditiesCondens) {
    vermoedens.push({ type: 'Condensatie / Binnenklimaat', score: 0.8 });
    adviezen.push({
      code: 'VENT1',
      titel: 'Verbeter ventilatie en vochtproductie',
      acties: ['Mechanische afvoer natte ruimtes', 'Raamroosters open / toevoer voorzien', 'Hygrostaat-sturing', 'Tijdelijke ontvochtiger'],
    });
  }

  const risingIndicaties =
    metingen.vochtmeterMuurVoet > metingen.vochtmeterMuurHoogte + 20 &&
    ['nitraat', 'chloride', 'nitraat/chloride'].includes(metingen.zoutTest);
  const risingKans = risingIndicaties || (symptomen.zoutuitbloei && !context.verergertBijRegen && !symptomen.lekNaRegen);
  if (risingKans) {
    vermoedens.push({ type: 'Optrekkend vocht', score: 0.7 });
    adviezen.push({
      code: 'RD1',
      titel: 'Wandinjectie + ontzouten + renovatiepleister',
      acties: ['Controleer bruggen/DPC', 'Injecteer waterkeringscrème', 'Verwijder zouthoudend pleisterwerk', 'Renovatiepleister toepassen'],
    });
  }

  const doorslaand =
    (context.verergertBijRegen || symptomen.lekNaRegen) && (symptomen.vochtplekken || symptomen.afbladderendeVerf || symptomen.zoutuitbloei);
  if (doorslaand) {
    vermoedens.push({ type: 'Doorslaand vocht (gevel)', score: 0.65 });
    adviezen.push({
      code: 'GEV1',
      titel: 'Gevelherstel + hydrofuge',
      acties: ['Herstel voegen/scheuren/goten', 'Hydrofuge (na proef), dampopen'],
    });
  }

  const kelderProbleem = d.gebouw.kelder && (symptomen.natteKimmen || symptomen.natteVloer || metingen.grondwaterdruk === 'hoog');
  if (kelderProbleem) {
    vermoedens.push({ type: 'Kelderinfiltratie / waterdruk', score: 0.8 });
    adviezen.push({
      code: 'KEL1',
      titel: 'Binnenafdichting + kimnaden + evt. pompput',
      acties: ['Kimband + afdichtmortel', '2‑laags slurry', 'Ventilatie/dehumidificatie na afdichting'],
    });
  }

  const lekkage = symptomen.plafondvlekken || context.dakgootProblemen || symptomen.lokalePlekBijSanitair || context.leidingwerkInDeBuurt;
  if (lekkage) {
    vermoedens.push({ type: 'Mogelijke lekkage (dak/leiding)', score: 0.6 });
    adviezen.push({ code: 'LEK1', titel: 'Lekdetectie en gerichte herstelling', acties: ['Thermografie/druktest/tracer', 'Herstel en lokaal bijwerken'] });
  }

  const waarschuwingen = [];
  if (d.veiligheid.asbestVerdacht) waarschuwingen.push('Asbestverdacht: eerst testen/veilig verwijderen.');
  if (d.veiligheid.zwamVerdacht) waarschuwingen.push('Mogelijke huiszwam: specialistische inspectie, houtvocht <20%.');

  return { vermoedens, adviezen, waarschuwingen, dauwpunt };
}

// ---------- Raming ----------
function raming(d, p) {
  const items = [];
  const add = (omschrijving, aant, eenheid, prijs) =>
    items.push({ omschrijving, aant, eenheid, prijs, totaal: Math.round(aant * prijs * 100) / 100 });

  const advCodes = new Set((analyse(d).adviezen || []).map((a) => a.code));

  if (advCodes.has('RD1')) {
    // gebruik lmKimnaad als lm-injectie, of reken m2MuurBehandelen voor pleister
    add('Wandinjectie', d.oppervlak.lmKimnaad || 10, 'lm', p.injectiePerM);
    add('Renovatiepleister', d.oppervlak.m2MuurBehandelen || 0, 'm²', p.renovatiePleisterPerM2);
  }
  if (advCodes.has('GEV1')) add('Hydrofuge gevel', d.oppervlak.m2MuurBehandelen || 0, 'm²', p.hydrofugePerM2);
  if (advCodes.has('KEL1')) {
    add('Tanking kelderwanden', d.oppervlak.m2Kelderwand || 0, 'm²', p.kelderTankingPerM2);
    add('Afdichten kimnaden', d.oppervlak.lmKimnaad || 0, 'lm', p.kimnaadPerLm);
  }
  if (advCodes.has('LEK1')) add('Lekdetectie', 1, 'stk', 250);

  const subtotaal = items.reduce((s, i) => s + i.totaal, 0);
  const btw = Math.round(subtotaal * 0.21 * 100) / 100;
  const totaal = Math.round((subtotaal + btw) * 100) / 100;
  return { items, subtotaal, btw, totaal };
}

// ---------- Component ----------
export default function App() {
  const [syncStatus, setSyncStatus] = useState(remoteDB ? 'paused' : 'offline');
  const [dossiers, setDossiers] = useState([]);
  const [d, setD] = useState(defaultDossier);
  const [prijzen, setPrijzen] = useState(defaultPrijzen);

  // INIT + sync
  useEffect(() => {
    load();
    if (remoteDB) {
      const h = localDB
        .sync(remoteDB, { live: true, retry: true })
        .on('change', load)
        .on('paused', () => setSyncStatus('paused'))
        .on('active', () => setSyncStatus('syncing'))
        .on('error', (e) => {
          console.error(e);
          setSyncStatus('error');
        });
      return () => h.cancel();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function load() {
    const all = await localDB.allDocs({ include_docs: true, descending: true });
    setDossiers(all.rows.map((r) => r.doc));
    setSyncStatus(remoteDB ? 'paused' : 'offline');
  }

  function newDossier() {
    setD(JSON.parse(JSON.stringify(defaultDossier)));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function saveOrUpdate() {
    try {
      if (d._id) {
        let doc = { ...d };
        if (!d._rev) {
          const latest = await localDB.get(d._id);
          doc._rev = latest._rev;
        }
        const res = await localDB.put(doc);
        setD({ ...doc, _rev: res.rev });
      } else {
        const res = await localDB.post({ ...d, datum: d.datum || new Date().toISOString() });
        setD({ ...d, _id: res.id, _rev: res.rev });
      }
      await load();
    } catch (e) {
      console.error('Opslaan mislukt:', e);
      alert('Opslaan mislukt. Zie console.');
    }
  }

  async function saveAsNew() {
    try {
      const copy = { ...d, _id: undefined, _rev: undefined, datum: new Date().toISOString() };
      const res = await localDB.post(copy);
      setD({ ...copy, _id: res.id, _rev: res.rev });
      await load();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      console.error('Opslaan als nieuw mislukt:', e);
      alert('Opslaan als nieuw mislukt. Zie console.');
    }
  }

  function openDossier(doc) {
    setD(JSON.parse(JSON.stringify(doc)));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  const resultaat = useMemo(() => analyse(d), [d]);
  const kosten = useMemo(() => raming(d, prijzen), [d, prijzen]);

  // ---------- PDFs ----------
  function pdfRapport() {
    const doc = new jsPDF();
    doc.setFontSize(14);
    doc.text('VochtVrij – Intern Rapport', 14, 16);
    doc.setFontSize(10);
    doc.text(`Datum: ${new Date(d.datum).toLocaleDateString()}`, 14, 22);
    doc.text(`Klant: ${d.klant.naam || '-'}`, 14, 28);
    doc.text(`Adres: ${d.klant.adres || '-'} ${d.klant.gemeente || ''}`, 14, 34);

    autoTable(doc, {
      startY: 42,
      head: [['Werkonderdeel', 'Aantal', 'Eenheid', 'Prijs', 'Totaal']],
      body: kosten.items.map((r) => [r.omschrijving, r.aant, r.eenheid, `€ ${r.prijs.toFixed(2)}`, `€ ${r.totaal.toFixed(2)}`]),
      styles: { fontSize: 9 },
    });
    let y = doc.lastAutoTable.finalY + 6;
    doc.text(`Subtotaal: € ${kosten.subtotaal.toFixed(2)}  |  BTW 21%: € ${kosten.btw.toFixed(2)}  |  Totaal: € ${kosten.totaal.toFixed(2)}`, 14, y);

    // Metingen & context
    y += 10;
    doc.setFontSize(12);
    doc.text('Metingen & context', 14, y);
    doc.setFontSize(10);
    autoTable(doc, {
      startY: y + 4,
      head: [['Parameter', 'Waarde']],
      body: [
        ['RH binnen', `${d.metingen.rhBinnen}%`],
        ['T binnen', `${d.metingen.tempBinnen} °C`],
        ['T oppervlak', `${d.metingen.tempOppervlak} °C`],
        ['CO₂', `${d.metingen.co2} ppm`],
        ['Vochtmeter voet/1m', `${d.metingen.vochtmeterMuurVoet} / ${d.metingen.vochtmeterMuurHoogte}`],
        ['Zouttest', d.metingen.zoutTest],
        ['Grondwaterdruk', d.metingen.grondwaterdruk],
        ['Bij regen erger', d.context.verergertBijRegen ? 'Ja' : 'Nee'],
        ['Seizoensgebonden', d.context.seizoensgebonden],
      ],
      styles: { fontSize: 9 },
    });

    // Adviezen
    y = doc.lastAutoTable.finalY + 8;
    doc.setFontSize(12);
    doc.text('Aanbevolen acties/pakketten', 14, y);
    autoTable(doc, {
      startY: y + 4,
      head: [['Code', 'Titel', 'Acties']],
      body: resultaat.adviezen.map((a) => [a.code, a.titel, a.acties.join('; ')]),
      styles: { fontSize: 9 },
    });

    // Notities
    y = doc.lastAutoTable.finalY + 8;
    doc.setFontSize(12);
    doc.text('Notities', 14, y);
    doc.setFontSize(10);
    doc.text(d.notities || '-', 14, y + 6, { maxWidth: 180 });

    doc.save(`VochtVrij_Rapport_${(d.klant.naam || 'klant').replace(/\s+/g, '_')}.pdf`);
  }

  function pdfOfferte() {
    const doc = new jsPDF();
    doc.setFontSize(16);
    doc.text('OFFERTE – VochtVrij', 14, 16);
    doc.setFontSize(10);
    doc.text(`Datum: ${new Date(d.datum).toLocaleDateString()}`, 14, 22);
    doc.text(`Aan: ${d.klant.naam || '-'}`, 14, 28);
    doc.text(`${d.klant.adres || '-'} ${d.klant.gemeente || ''}`, 14, 34);

    autoTable(doc, {
      startY: 42,
      head: [['Omschrijving', 'Aantal', 'Eenheid', 'Prijs', 'Totaal']],
      body: kosten.items.map((r) => [r.omschrijving, r.aant, r.eenheid, `€ ${r.prijs.toFixed(2)}`, `€ ${r.totaal.toFixed(2)}`]),
      styles: { fontSize: 10 },
    });

    let y = doc.lastAutoTable.finalY + 8;
    doc.setFontSize(12);
    doc.text(`Subtotaal: € ${kosten.subtotaal.toFixed(2)}`, 14, y);
    doc.text(`BTW (21%): € ${kosten.btw.toFixed(2)}`, 14, y + 6);
    doc.setFontSize(14);
    doc.text(`TOTAAL: € ${kosten.totaal.toFixed(2)}`, 14, y + 16);

    doc.setFontSize(9);
    doc.text('Geldig 30 dagen. Onder voorbehoud van definitieve opmeting en ondergrond.', 14, y + 26);

    doc.save(`VochtVrij_Offerte_${(d.klant.naam || 'klant').replace(/\s+/g, '_')}.pdf`);
  }

  // ---------- UI ----------
  return (
    <div className="app">
      <header>
        <h1>VochtVrij Intake & Advies</h1>
        <p>Status: {syncStatus}{remoteDB ? ' (sync klaar)' : ' (offline)'}</p>
      </header>

      {/* KLANT */}
      <section>
        <h2>Klant</h2>
        <Row>
          <Label title="Naam"><Input value={d.klant.naam} onChange={(e) => setD({ ...d, klant: { ...d.klant, naam: e.target.value } })} /></Label>
          <Label title="E-mail"><Input value={d.klant.email} onChange={(e) => setD({ ...d, klant: { ...d.klant, email: e.target.value } })} /></Label>
          <Label title="Telefoon"><Input value={d.klant.telefoon} onChange={(e) => setD({ ...d, klant: { ...d.klant, telefoon: e.target.value } })} /></Label>
          <Label title="Adres"><Input value={d.klant.adres} onChange={(e) => setD({ ...d, klant: { ...d.klant, adres: e.target.value } })} /></Label>
          <Label title="Gemeente"><Input value={d.klant.gemeente} onChange={(e) => setD({ ...d, klant: { ...d.klant, gemeente: e.target.value } })} /></Label>
        </Row>
        <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
          <button onClick={saveOrUpdate}>{d._id ? 'Opslaan (bijwerken)' : 'Opslaan'}</button>
          <button onClick={saveAsNew}>Opslaan als nieuw</button>
          <button onClick={newDossier}>Nieuw dossier</button>
        </div>
        <p style={{ marginTop: 6, color: '#555' }}>Status: {d._id ? 'Bestaand dossier' : 'Nieuw (nog geen ID)'}</p>
      </section>

      {/* GEBOUW */}
      <section>
        <h2>Gebouw</h2>
        <Row>
          <Label title="Bouwjaar"><Input value={d.gebouw.bouwjaar} onChange={(e) => setD({ ...d, gebouw: { ...d.gebouw, bouwjaar: e.target.value } })} /></Label>
          <Label title="Type">
            <Select value={d.gebouw.type} onChange={(e) => setD({ ...d, gebouw: { ...d.gebouw, type: e.target.value } })} options={['woning', 'appartement', 'bedrijfspand']} />
          </Label>
          <Label title="Kelder"><Toggle value={d.gebouw.kelder} onChange={(v) => setD({ ...d, gebouw: { ...d.gebouw, kelder: v } })} /></Label>
          <Label title="Spouw"><Toggle value={d.gebouw.spouw} onChange={(v) => setD({ ...d, gebouw: { ...d.gebouw, spouw: v } })} /></Label>
          <Label title="DPC/waterkering aanwezig?"><Toggle value={d.gebouw.dpcAanwezig} onChange={(v) => setD({ ...d, gebouw: { ...d.gebouw, dpcAanwezig: v } })} /></Label>
          <Label title="Ventilatie">
            <Select
              value={d.gebouw.ventilatie}
              onChange={(e) => setD({ ...d, gebouw: { ...d.gebouw, ventilatie: e.target.value } })}
              options={['onbekend', 'slecht', 'voldoende', 'goed', 'mechanisch']}
            />
          </Label>
        </Row>
      </section>

      {/* SYMPTOMEN */}
      <section>
        <h2>Symptomen</h2>
        <Row>
          {Object.entries(d.symptomen).map(([k, v]) => (
            <Label key={k} title={
              ({
                vochtplekken: 'Vochtplekken op muren',
                schimmel: 'Schimmel zichtbaar',
                condensOpRamen: 'Condens op ramen',
                afbladderendeVerf: 'Afbladderende verf/pleister',
                zoutuitbloei: 'Zoutuitbloei/efflorescentie',
                mufGeur: 'Muffe geur',
                natteVloer: 'Natte vloer',
                natteKimmen: 'Natte kimnaad (wand-vloer)',
                lekNaRegen: 'Lek/vlekken na regen',
                plafondvlekken: 'Vlekken plafond/dak',
                lokalePlekBijSanitair: 'Lokale plek bij sanitair/leidingen',
              }[k] || k)
            }>
              <Toggle value={v} onChange={(val) => setD({ ...d, symptomen: { ...d.symptomen, [k]: val } })} />
            </Label>
          ))}
        </Row>
      </section>

      {/* METINGEN */}
      <section>
        <h2>Metingen</h2>
        <Row>
          <Label title="RH binnen (%)"><NumberInput value={d.metingen.rhBinnen} onChange={(e) => setD({ ...d, metingen: { ...d.metingen, rhBinnen: Number(e.target.value) } })} /></Label>
          <Label title="Temp. binnen (°C)"><NumberInput value={d.metingen.tempBinnen} onChange={(e) => setD({ ...d, metingen: { ...d.metingen, tempBinnen: Number(e.target.value) } })} /></Label>
          <Label title="Koudste oppervlak (°C)"><NumberInput value={d.metingen.tempOppervlak} onChange={(e) => setD({ ...d, metingen: { ...d.metingen, tempOppervlak: Number(e.target.value) } })} /></Label>
          <Label title="CO₂ (ppm)"><NumberInput value={d.metingen.co2} onChange={(e) => setD({ ...d, metingen: { ...d.metingen, co2: Number(e.target.value) } })} /></Label>
          <Label title="Vochtmeter voet (0–100)"><NumberInput value={d.metingen.vochtmeterMuurVoet} onChange={(e) => setD({ ...d, metingen: { ...d.metingen, vochtmeterMuurVoet: Number(e.target.value) } })} /></Label>
          <Label title="Vochtmeter 1 m (0–100)"><NumberInput value={d.metingen.vochtmeterMuurHoogte} onChange={(e) => setD({ ...d, metingen: { ...d.metingen, vochtmeterMuurHoogte: Number(e.target.value) } })} /></Label>
          <Label title="Zouttest">
            <Select value={d.metingen.zoutTest} onChange={(e) => setD({ ...d, metingen: { ...d.metingen, zoutTest: e.target.value } })} options={['onbekend', 'negatief', 'nitraat', 'chloride', 'nitraat/chloride']} />
          </Label>
          <Label title="Grondwaterdruk (kelder)">
            <Select value={d.metingen.grondwaterdruk} onChange={(e) => setD({ ...d, metingen: { ...d.metingen, grondwaterdruk: e.target.value } })} options={['onbekend', 'laag', 'middel', 'hoog']} />
          </Label>
        </Row>
      </section>

      {/* CONTEXT */}
      <section>
        <h2>Context</h2>
        <Row>
          <Label title="Erger bij regen?"><Toggle value={d.context.verergertBijRegen} onChange={(v) => setD({ ...d, context: { ...d.context, verergertBijRegen: v } })} /></Label>
          <Label title="Seizoensgebonden">
            <Select value={d.context.seizoensgebonden} onChange={(e) => setD({ ...d, context: { ...d.context, seizoensgebonden: e.target.value } })} options={['onbekend', 'winter', 'zomer', 'geen']} />
          </Label>
          <Label title="Dakgoot/afvoer problemen?"><Toggle value={d.context.dakgootProblemen} onChange={(v) => setD({ ...d, context: { ...d.context, dakgootProblemen: v } })} /></Label>
          <Label title="Leidingwerk in de buurt?"><Toggle value={d.context.leidingwerkInDeBuurt} onChange={(v) => setD({ ...d, context: { ...d.context, leidingwerkInDeBuurt: v } })} /></Label>
          <Label title="Recente werken"><Input value={d.context.recenteWerken} onChange={(e) => setD({ ...d, context: { ...d.context, recenteWerken: e.target.value } })} /></Label>
        </Row>
      </section>

      {/* OPPERVLAKTES */}
      <section>
        <h2>Oppervlaktes (raming)</h2>
        <Row>
          <Label title="M² muur behandelen"><NumberInput value={d.oppervlak.m2MuurBehandelen} onChange={(e) => setD({ ...d, oppervlak: { ...d.oppervlak, m2MuurBehandelen: Number(e.target.value) } })} /></Label>
          <Label title="Lopende meter kimnaad"><NumberInput value={d.oppervlak.lmKimnaad} onChange={(e) => setD({ ...d, oppervlak: { ...d.oppervlak, lmKimnaad: Number(e.target.value) } })} /></Label>
          <Label title="M² kelderwand"><NumberInput value={d.oppervlak.m2Kelderwand} onChange={(e) => setD({ ...d, oppervlak: { ...d.oppervlak, m2Kelderwand: Number(e.target.value) } })} /></Label>
          <Label title="M² vloer"><NumberInput value={d.oppervlak.m2Vloer} onChange={(e) => setD({ ...d, oppervlak: { ...d.oppervlak, m2Vloer: Number(e.target.value) } })} /></Label>
        </Row>
      </section>

      {/* BUDGET & VEILIGHEID */}
      <section>
        <h2>Budget & Veiligheid</h2>
        <Row>
          <Label title="Budget (indicatief)">
            <Select value={d.budget.max} onChange={(e) => setD({ ...d, budget: { ...d.budget, max: e.target.value } })} options={['onbekend', '<2000', '2000-5000', '>5000']} />
          </Label>
          <Label title="Prioriteit">
            <Select value={d.budget.prioriteit} onChange={(e) => setD({ ...d, budget: { ...d.budget, prioriteit: e.target.value } })} options={['oorzaak eerst', 'cosmetisch eerst', 'snelle noodoplossing']} />
          </Label>
          <Label title="Asbest verdacht?"><Toggle value={d.veiligheid.asbestVerdacht} onChange={(v) => setD({ ...d, veiligheid: { ...d.veiligheid, asbestVerdacht: v } })} /></Label>
          <Label title="Zwam verdacht?"><Toggle value={d.veiligheid.zwamVerdacht} onChange={(v) => setD({ ...d, veiligheid: { ...d.veiligheid, zwamVerdacht: v } })} /></Label>
        </Row>
      </section>

      {/* NOTITIES */}
      <section>
        <h2>Notities</h2>
        <textarea
          rows={4}
          value={d.notities}
          onChange={(e) => setD({ ...d, notities: e.target.value })}
          style={{ width: '100%', padding: 10, borderRadius: 6, border: '1px solid #d1d5db' }}
          placeholder="Extra observaties, foto referenties, afspraken…"
        />
      </section>

      {/* ANALYSE & RAMING */}
      <section>
        <h2>Analyse & Raming</h2>
        <Row>
          <div>
            <h3>Vermoedelijke oorzaken</h3>
            {resultaat.vermoedens.length === 0 ? (
              <p>Geen duidelijke indicatie — vul metingen/symptomen verder aan.</p>
            ) : (
              <ul>
                {resultaat.vermoedens.map((v, i) => (
                  <li key={i}>{v.type} — zekerheid ± {Math.round(v.score * 100)}%</li>
                ))}
              </ul>
            )}
            {resultaat.waarschuwingen.length > 0 && (
              <div style={{ marginTop: 8, padding: 8, borderRadius: 8, background: '#fffbeb', border: '1px solid #fde68a' }}>
                <strong>Waarschuwingen:</strong>
                <ul>{resultaat.waarschuwingen.map((w, i) => <li key={i}>{w}</li>)}</ul>
              </div>
            )}
          </div>
          <div>
            <h3>Aanbevolen acties</h3>
            <ul>
              {resultaat.adviezen.map((a, i) => (
                <li key={i}>
                  <strong>{a.titel}</strong> ({a.code}) — {a.acties.join('; ')}
                </li>
              ))}
            </ul>
          </div>
        </Row>
      </section>

      {/* PRIJZEN */}
      <section>
        <h2>Prijsinstellingen</h2>
        <Row>
          <Label title="Wandinjectie (€/lm)"><NumberInput value={prijzen.injectiePerM} onChange={(e) => setPrijzen({ ...prijzen, injectiePerM: Number(e.target.value) })} /></Label>
          <Label title="Renovatiepleister (€/m²)"><NumberInput value={prijzen.renovatiePleisterPerM2} onChange={(e) => setPrijzen({ ...prijzen, renovatiePleisterPerM2: Number(e.target.value) })} /></Label>
          <Label title="Hydrofuge (€/m²)"><NumberInput value={prijzen.hydrofugePerM2} onChange={(e) => setPrijzen({ ...prijzen, hydrofugePerM2: Number(e.target.value) })} /></Label>
          <Label title="Kelder tanking (€/m²)"><NumberInput value={prijzen.kelderTankingPerM2} onChange={(e) => setPrijzen({ ...prijzen, kelderTankingPerM2: Number(e.target.value) })} /></Label>
          <Label title="Kimnaden (€/lm)"><NumberInput value={prijzen.kimnaadPerLm} onChange={(e) => setPrijzen({ ...prijzen, kimnaadPerLm: Number(e.target.value) })} /></Label>
          <Label title="Uurloon (€/u)"><NumberInput value={prijzen.uurloon} onChange={(e) => setPrijzen({ ...prijzen, uurloon: Number(e.target.value) })} /></Label>
        </Row>
      </section>

      {/* EXPORT */}
      <section>
        <h2>Exporteren</h2>
        <button onClick={pdfRapport}>PDF – Intern rapport</button>
        <button onClick={pdfOfferte}>PDF – Offerte</button>
      </section>

      {/* LIJST */}
      <section>
        <h2>Alle dossiers</h2>
        <div style={{ marginBottom: 8 }}>
          <button onClick={load}>Vernieuwen</button>
        </div>
        {dossiers.length === 0 ? (
          <p>Er zijn nog geen dossiers. Vul hierboven gegevens in en klik <strong>Opslaan</strong>.</p>
        ) : (
          <ul>
            {dossiers.map((doc) => {
              const selected = d?._id === doc._id;
              return (
                <li
                  key={doc._id}
                  onClick={() => openDossier(doc)}
                  style={{
                    padding: '10px',
                    borderRadius: 6,
                    marginBottom: 6,
                    cursor: 'pointer',
                    border: selected ? '2px solid #0ea5e9' : '1px solid #e5e7eb',
                    background: selected ? '#eff6ff' : '#f9fafb',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                  title="Klik om dit dossier te openen"
                >
                  <span>
                    {new Date(doc.datum).toLocaleString()} — {doc.klant?.naam || '(geen naam)'}
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      openDossier(doc);
                    }}
                  >
                    Open
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {d?._id && (
          <p style={{ marginTop: 8 }}>
            Geselecteerd: <strong>{d.klant?.naam || '(geen naam)'}</strong> — <code>{d._id}</code>
          </p>
        )}
      </section>

      <footer>
        <small>© {new Date().getFullYear()} VochtVrij — Offline‑first. Sync: {remoteDB ? 'aan' : 'uit'}</small>
      </footer>
    </div>
  );
}
