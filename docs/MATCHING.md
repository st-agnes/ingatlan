# Ajánlások és távolságalapú megfelelés

A megfelelés a keresési feltételek megsértéséből képzett, súlyozott távolság. A teljesülő vagy nem megadott feltételek eltérése nulla. A részleges eredmény képlete `Q = Σ(w × d²)`, majd `match = round(100 × exp(-sqrt(Q)))`. A teljes egyezés 100, minden részleges eredmény legfeljebb 99. Nincs a kitöltött feltételek számával növekvő nevező: egy új, teljesülő feltétel nem javít fel egy korábbi súlyos eltérést.

Felfedezésben csak legalább **20%-os** relevanciájú találatok jelennek meg. Az alsó határ a kerekített százalékra vonatkozik, és a MySQL még a rendezés és a legfeljebb 50 eredmény kiválasztása előtt alkalmazza. A pontos találatok elfogyása után a részlegesek automatikusan folytatódnak, külön gomb vagy beleegyezés nélkül. Ezek kiválasztása ugyanazt a valódi földrajzi eltérést és alsó határt használja; a 20% alatti jelölteket nem adja vissza. A közvetlenül megnyitott hirdetés értékelése és a beérkezett érdeklődés nem tűnik el ettől a felfedezési korláttól.

Az ár, szobaszám és alapterület eltérése a megfelelő keresési határhoz viszonyított arány. Csak a megkötés megsértése számít: a minimumot meghaladó érték nem hiba. Ezek az eltérések nincsenek 1-re levágva. A kategorikus, logikai és sorrendi paramétereknél a közös C#/JavaScript szabályok határozzák meg az eltérést; a hiányzó adat nem bizonyítja egy megadott feltétel teljesülését.

## Súlyok

| Feltétel | Súly |
|---|---:|
| Helyszín | 1,5 |
| Maximum ár | 1,2 |
| Minimum szobaszám | 1,1 |
| Minimum alapterület | 1 |
| Állapot | 0,36 |
| Emelet és kapcsolódó megkötései | 0,25 |
| Maximum alapterület | 0,16 |
| Maximum szobaszám | 0,16 |
| Minimum ár | 0,09 |
| Lift | 0,09 |
| Erkély, légkondi, saját kert, energetikai minimum | egyenként 0,04 |
| Falazat | 0,0225 |
| Fűtés | 0,0169 |
| Épület kora | 0,0144 |
| Belmagasság, kilátás | egyenként 0,01 |

Az ár és a minimum alapterület súlya közel van egymáshoz. Az eredeti, különálló ár-érték és 0–100-as keresésfókusz-mutató szemantikája megmaradt. Ezek nem adják hozzá magukat a megfelelési százalékhoz.

## Telek

Teleknél a terület az `area`, a keresési határok a `minArea` és `maxArea`; nincs külön hozzáadott `lotArea`. A szobaszám, állapot, épületkora, falazat, fűtés, energetika, emelet, lift, erkély és a többi lakóingatlan-jellemző sem a megfelelési százalékban, sem a keresésfókuszban, sem az ár-értékben nem számít. Az ár és helyszín meglévő szabályai, köztük a privát/publikus keret, változatlanul érvényesek.

| Telekfeltétel | Távolságsúly |
|---|---:|
| Telek típusa | 0,64 |
| Minimum beépíthetőség | 0,49 |
| Építési övezet | 0,36 |
| Fekvés | 0,25 |
| Minimum építménymagasság | 0,09 |
| Villany, víz, gáz, csatorna | egyenként 0,04 |

A típus, fekvés, övezet és minden közmű egy külön VAGY-lista; a különböző mezők között ÉS kapcsolat van. A közműstátuszok: `plot` (telken belül), `street` (utcában), `none` (nincs). Ezek egymástól különálló tények; az üres, ismeretlen érték nem egyezik a `none` értékkel. Megadott kategória sikertelenségekor az eltérés 1. A beépíthetőség és építménymagasság keresési értékei minimumok: ismert eladói maximum esetén `d = max(0, (minimum − maximum) / minimum)`. Nulla minimumot az ismert nulla is teljesít; ismeretlen maximum esetén az eltérés mindig 1.

A telekkeresés fókuszában a meglévő ár- és területsúlyok mellett a típus 22, beépíthetőség 16, övezet 10, fekvés 7, építménymagasság és közművenként 3 a súly. A kategóriák szűkítése a választások számának négyzetgyökével arányos, mint a lakóingatlanoknál. A minimumok erőssége `0,5 + 0,5 × clamp(minimum / skála, 0, 1)`, 100%-os beépíthetőségi és 20 méteres magassági skálával.

A telek ár-értéke `terület / millió forintos ár × (1 + min(0,25, minőségi korrekció))`. A korrekció beépíthetőségből legfeljebb 10%, magasságból 12 méterig legfeljebb 2%, közművenként telken belüli helyzetnél 2%, utcai helyzetnél 0,5%. Az ismeretlen és hiányzó közmű nem ad korrekciót. E képlet C#-, MySQL- és böngészős változata azonos.

## Helyszín

A kiválasztott helyek között VAGY kapcsolat van. A pontosan megfelelő helyszín eltérése nulla. Más helyszínű ingatlan esetén a legközelebbi kiválasztott **terület eredeti poligonjától** mért geodéziai távolság számít, 20 km-es skálával: `d = távolság_km / 20`. A városon/városrészen belüli eltérés nulla; nem a középponttól mérünk. A városkörnyék a tagtelepülések területeit jelenti.

Az utcáknak egyelőre nincs közelségi geometriájuk. Vegyes keresésnél a közeli találatokhoz csak a nem utca jellegű kijelölések adnak területet; a kiválasztott, látható utca továbbra is bizonyíthat pontos helyszínegyezést. **Kizárólag utcákat tartalmazó keresésnél a helyszín továbbra is kizáró feltétel.** Rejtett utca nem felel meg utcaválasztásnak. Ismeretlen koordinátával csak a korábbi, bizonyítható pontos helyszínegyezés használható, közelséget nem találgatunk. Az ingatlantípus továbbra is kizáró feltétel.

## MySQL és adatfrissítés

A MySQL szűri, pontozza és rendezi a jelölteket; a backend csak a végső, legfeljebb 50 pár azonosítóját és rangsorolási adatait kapja meg. A teljes hirdetést és az összehasonlítás szövegét csak ezekhez tölti be. Nincs jelöltenkénti hálózati adatbázis-hívás vagy a teljes országos találati halmaz C#-ba olvasása.

Először külön, geodéziai távolságszámítás nélküli SQL keresi a tökéletes találatokat. A részlegesekhez a rendszer 5/20/80/320 km-es, konzervatív földrajzi ablakokat vizsgál, szükség esetén korlátlan SQL-lekérdezéssel. A korábbi pontos helyszínegyezések minden ablakban megmaradnak. Akkor áll meg, ha a még nem vizsgált jelöltek legjobb lehetséges kerekített pontszáma már rosszabb az 50. eredményénél, vagy már a 20%-os alsó határt sem érheti el; a kedvelési prioritás és a holtversenyek is számítanak. Ha van még pontos találat, az ajánlási oldal nem indít külön részleges-elérhetőségi lekérdezést. Ha a pontos lekérdezés üres, ugyanabban a kérésben betölti a legjobb legfeljebb 50 részleges találatot. Az 50-es kliensoldali puffer és a háttérben végzett utántöltés megmarad; nem fut teljes ajánláskeresés minden döntés után.

Keresőként a sorrend százalék, korábbi bejövő kedvelés, ár-érték. Eladóként bejövő kedvelés, százalék, keresésfókusz. A teljes és részleges találatok külön fázisban maradnak; a teljes egyezések elfogyása után a részlegesek automatikusan következnek. A régebbi kliensből érkező `includeApproximate` és `allowApproximate` jelzők nem szabályozzák a hozzáférést. A szerver továbbra is tiltja a részleges felfedezési döntést, ha az aktív profilhoz még van el nem bírált pontos találat; az igazolt közvetlen hirdetésválasz kivétele megmarad. Eladói nézetben kizárólag a publikus maximum ár, keresői nézetben a tulajdonos tényleges kerete számít.

A natív `MatchingLocationAreas` táblában a 3155 település, 4308 városrész és 23 budapesti kerület teljes geometriája egyetlen példányban található; a `MatchingLocationMembers` tartalmazza a választások területeit. Az ingatlan kötelező, térben indexelt pontja a `Properties.Position`. A helyszínlisták forrása az indexelt `SearchLocations` és `PropertyNeighborhoods`, külön tárolt JSON-másolat nélkül. A keresés közvetlenül a mentéskor ellenőrzött `Properties.StreetId` értékével egyeztet, az utca elrejtését továbbra is figyelembe véve. A sémafrissítés, import és korlátos visszatöltés telepítéskor fut; a kiszolgáló példányok induláskor csak a kész állapotot ellenőrzik. A kanonikus helyazonosítók bináris összehasonlítást kapnak: például Komló és Kömlő külön hely marad. Részletek: [helyszíntárolás](LOCATION-STORAGE.md).

A földrajzi ablakok és indexek csökkentik a vizsgált jelöltek számát, de legrosszabb esetben sok sor kiértékelése továbbra is szükséges. A `LIMIT 50` a továbbított sorok számát korlátozza; nem önmagában bizonyítja a lekérdezés gyorsaságát. Rövid élettartamú ajánlás-gyorsítótár ebben a változatban nem kerül be: az aktuális döntések és módosítások azonnali érvényessége megmarad.

## Böngészős demó és ellenőrzés

A hosted alkalmazás az API MySQL-ben számolt eredményeit használja, és nem pontozza újra a nyilvános DTO-kat. Az önálló helyi demó ugyanazt a pontozási képletet használja, de késleltetetten betöltött, egyszerűsített térképi megjelenítési poligonokból közelíti a távolságot. Hiányzó geometria/koordináta esetén marad a szigorú helyszínegyezés. A demó távolsága ezért nem tekinthető a teljes backendgeometria pontos reprodukciójának.

A közös pontozási példák, .NET- és Node-tesztek mellett a MySQL 8.4 API smoke ellenőrzi a térbeli táblákat, koordinátaszinkront, poligonhatár-távolságot, adatbázis/képlet paritást, mindkét szerepkört, az automatikus részleges folytatást és a 250 m² helyett 50 m² súlyos eltérés felhígításának tilalmát. A régi sémáról frissítés és az ismételt indulás is a meglévő CI része.

Az emeletválasztás felső keresési csoportja „8 vagy afölötti”. A korábban eltárolt 9/10/11-es keresési csoportok olvasáskor ebbe kerülnek; az eladó korábbi, pontatlan 9+ adata továbbra sem válik ismert 8. emeletté. A „Tetőtér” a megjelölt emeletek alternatívája: például 3. emeleti **vagy** tetőtéri ingatlan. Az emeleteltérés e két alternatíva közül a kedvezőbbet veszi. A „kivéve tetőtér”, a földszint/zárószint kizárása és a lift követelménye ettől függetlenül érvényesül.

A publikus részletező oldalak bejelentkezve ugyanezt az adatbázisoldali páronkénti értékelést használják. A döntés a meglévő tranzakciós végponton történik, így az aktív profil, a privát/publikus árkeret, a tökéletes találatok elsőbbsége és a kreditterhelés szabályai itt is érvényesek. A térképes megjelenítés külön publikus leíróból dolgozik: látható teljes címnél Google Térkép-keresőlink, rejtett címnél a legkisebb tartalmazó városrész eredeti poligonja vagy a település körvonala. Tulajdonosi koordináta nem kerül ebbe a válaszba.
