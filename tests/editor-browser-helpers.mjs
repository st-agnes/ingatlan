/** Navigate the real themed editor without unhiding fields or bypassing validation. */
import assert from 'node:assert/strict';

async function press(page, locator, interact) {
  if (interact) return interact(locator);
  return await page.evaluate(() => navigator.maxTouchPoints > 0) ? locator.tap() : locator.click();
}

export async function editorStep(page, index, interact) {
  const target = page.locator(`#editor-step-button-${index}`);
  await press(page, target, interact);
  await page.waitForFunction(expected => {
    const section = document.getElementById(`editor-step-${expected}`);
    return section && !section.hidden;
  }, index);
  assert.equal(await target.getAttribute('aria-current'), 'step');
}

/** Prove failed navigation explains the current field without hiding the feedback off-screen. */
export async function assertRequiredFeedback(page, id, {focus = id, group} = {}) {
  await page.waitForFunction(({id, focus}) => {
    const error = document.getElementById(id), target = document.getElementById(focus);
    if (!error?.isConnected || !target || !error.textContent.trim()) return false;
    const box = error.getBoundingClientRect(), style = getComputedStyle(error);
    if (box.width <= 0 || box.height <= 0 || box.top < 0 || box.bottom > innerHeight || style.visibility !== 'visible' || document.activeElement !== target) return false;
    const x = Math.max(0, Math.min(innerWidth - 1, box.left + box.width / 2)), y = box.top + box.height / 2;
    const hit = document.elementFromPoint(x, y);
    return hit === error || error.contains(hit);
  }, {id, focus});
  const feedback = await page.locator('#' + id).evaluateAll(elements => elements.map(error => ({text: error.textContent.trim(), role: error.getAttribute('role'), standardStyle: error.classList.contains('editor-field-error')})));
  assert.equal(feedback.length, 1, 'Required-field feedback must have one live, unambiguous target');
  assert.equal(feedback[0].role, 'alert');
  assert.equal(feedback[0].standardStyle, true, 'Native and illustrated fields share the visible error style');
  assert.ok(feedback[0].text.length > 5, 'The error explains what needs to be completed');
  if (group) assert.equal(await page.locator('#' + group).getAttribute('aria-invalid'), 'true');
  return feedback[0];
}

/** Resolve named topics while keeping numeric editorStep calls physical and explicit. */
export async function editorTopicIndex(page, topic) {
  const seller = await page.locator('#f-price').count() > 0;
  const order = seller ? ['type','location','bounds','attributes','equipment','final'] : ['location','type','bounds','attributes','equipment','final'];
  const index = order.indexOf(topic);assert.ok(index >= 0, 'Unknown editor topic: ' + topic);
  return index;
}

export async function editorTopic(page, topic, interact) {
  const index = await editorTopicIndex(page, topic);await editorStep(page, index, interact);return index;
}

/** Choose a type, retain the selection screen, then explicitly continue one physical topic. */
export async function choosePropertyType(page, value, interact) {
  const index = await editorTopic(page, 'type', interact);
  const card = page.locator(`[data-property-type="${value}"]`);
  await press(page, card, interact);
  assert.equal(await page.locator('#f-type').inputValue(), value);
  assert.equal(await card.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator(`#editor-step-button-${index}`).getAttribute('aria-current'), 'step', 'Choosing a type must wait for the explicit Next action');
  await press(page, page.locator('#editor-next'), interact);
  await page.waitForFunction(expected => !document.getElementById(`editor-step-${expected}`)?.hidden, index + 1);
  assert.equal(await page.locator(`#editor-step-button-${index + 1}`).getAttribute('aria-current'), 'step');
}

/** Location controls use their native validation bubble without an obscuring inline duplicate. */
export async function assertLocationRequired(page, {seller = false} = {}) {
  const expected = seller ? 'Add meg, melyik településen található az ingatlan.' : 'Adj meg legalább egy helyszínt.';
  await page.waitForFunction(expected => {const input=document.getElementById('location-input');return input===document.activeElement&&!input.validity.valid&&input.validationMessage===expected;}, expected);
  assert.equal(await page.locator('#location-input').getAttribute('aria-invalid'), 'true');
  assert.equal(await page.locator('#location-error:visible').count(), 0, 'The native location bubble has no duplicate inline alert');
  assert.equal(await page.locator('#location-input').evaluate(input=>{const box=input.getBoundingClientRect();const hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);return hit===input;}), true, 'A location error leaves the query directly editable');
}

/** Set a cycling amenity or an optional illustrated single choice through its visible control. */
export async function setAttributeChoice(page, name, value, interact) {
  value = value == null ? '' : String(value);
  const input = await editorField(page, `#f-${name}`, interact);
  const before = await input.inputValue();
  if (before === value) return input;
  const cycle = page.locator(`[data-amenity-cycle="${name}"]`);
  if (await cycle.count()) {
    for (let count = 0; count < 3 && await input.inputValue() !== value; count++) await press(page, cycle, interact);
    assert.equal(await input.inputValue(), value, `${name} cycles through unknown, present and absent`);
    return input;
  }
  const radio = page.locator(`input[type="radio"][name="${name}"][value="${value}"]`);
  if (await radio.count()) {
    await press(page, page.locator('label').filter({has: radio}), interact);
    assert.equal(await radio.isChecked(), true);
    assert.equal(await page.locator(`input[type="radio"][name="${name}"]:checked`).count(), 1);
    assert.equal(await input.inputValue(), value);
    return input;
  }
  const card = page.locator(`[data-attribute-name="${name}"][data-attribute-value="${value || before}"]`);
  await press(page, card, interact);
  assert.equal(await input.inputValue(), value);
  return input;
}

/** Choose exact seller floors through the drawn building, including its top Other row. */
export async function setSellerFloor(page, value, interact) {
  return setFloorCards(page, 'floor', value, interact);
}

export async function setBuildingFloors(page, value, interact) {
  return setFloorCards(page, 'buildingFloors', value, interact);
}

/** Explicit valid seller setup for scenarios whose subject is unrelated to building attributes. */
export async function fillRequiredSellerAttributes(page, interact, {condition = 'Jó', floor = '1', buildingFloors = '4'} = {}) {
  if (!await page.locator('#f-condition').inputValue()) await setAttributeChoice(page, 'condition', condition, interact);
  if (['Lakás', 'Üzlethelyiség'].includes(await page.locator('#f-type').inputValue())) {
    if (!await page.locator('#f-buildingFloors').inputValue()) await setBuildingFloors(page, buildingFloors, interact);
    if (!await page.locator('#f-floor').inputValue()) await setSellerFloor(page, floor, interact);
  }
}

async function setFloorCards(page, name, value, interact) {
  const input = await editorField(page, '#f-' + name, interact), target = value == null ? '' : String(value), before = await input.inputValue();
  const mode = await page.locator('#' + name + '-group').getAttribute('data-choice-mode');
  if (before === target && mode !== 'legacy-upper') return input;
  const choice = Number(target) > 8 ? 'other' : target;
  const card = target
    ? page.locator(`.building-floor-row[data-building-number="${name}"][data-building-number-value="${choice}"]`)
    : page.locator(`[data-building-number="${name}"][aria-pressed="true"]`);
  if (!target || await card.getAttribute('aria-pressed') !== 'true') await press(page, card, interact);
  if (target && Number(target) > 8) await page.locator('#f-' + name + 'Other').fill(target);
  assert.equal(await input.inputValue(), target);
  if (target && Number(target) > 8) await assertRequiredFieldLabels(page);
  return input;
}

/** The certificate selector is a real, discrete range control with a textual value. */
export async function setEnergyRating(page, value, interact, {search = false} = {}) {
  const name = search ? 'minEnergyRating' : 'energyRating', input = await editorField(page, '#f-' + name, interact);
  const order = ['', 'I', 'H', 'G', 'F', 'E', 'D', 'C', 'B', 'A', 'A+', 'A++', 'A+++'], index = order.indexOf(value || '');
  assert.ok(index >= 0, 'Choose a current Hungarian certificate category');
  const slider = page.locator('#f-' + name + '-slider');
  assert.equal(await slider.getAttribute('type'), 'range');
  assert.equal(await slider.getAttribute('min'), '0');assert.equal(await slider.getAttribute('max'), '12');
  await slider.focus();if(index===0&&await input.inputValue())await slider.press('ArrowRight');await slider.press('Home');
  for (let step = 0; step < index; step++) await slider.press('ArrowRight');
  assert.equal(await input.inputValue(), value || '');
  assert.equal(await slider.inputValue(), String(index));
  return input;
}

/** The seller's year is a discrete range; unknown and the 1950-or-earlier sentinel are not exact years. */
export async function setConstructionYear(page, value, interact, {exact = false} = {}) {
  const input = await editorField(page, '#f-constructionYear', interact), slider = page.locator('#f-constructionYear-slider');
  const year = value == null || value === '' ? null : Number(value), index = year == null ? 0 : year === 1950 ? 5 : year - 1940;
  const currentYear = new Date().getUTCFullYear(), maximum = currentYear - 1940;
  assert.ok(year == null || Number.isInteger(year) && year >= 1950 && year <= currentYear);
  assert.equal(await slider.getAttribute('type'), 'range');assert.equal(await slider.getAttribute('min'), '0');assert.equal(await slider.getAttribute('max'), String(maximum));
  await slider.focus();await slider.press(index <= maximum / 2 ? 'Home' : 'End');
  for (let count = 0; count < Math.min(index, maximum - index); count++) await slider.press(index <= maximum / 2 ? 'ArrowRight' : 'ArrowLeft');
  assert.equal(await input.inputValue(), year == null ? '' : String(year));
  const precision = page.locator('#f-constructionYearExact');
  if (year != null && year > 1950) {
    if (await precision.isChecked() !== exact) await press(page, page.locator('label').filter({has: precision}), interact);
    assert.equal(await precision.isChecked(), exact);
    assert.equal((await page.locator('#constructionYear-value').innerText()).trim(), exact ? String(year) : `${year} körüli`);
  } else {
    assert.equal(await precision.isVisible(), false);assert.equal(await precision.isChecked(), false);
    assert.equal((await page.locator('#constructionYear-value').innerText()).trim(), year == null ? 'Nincs megadva' : '1950 vagy az előtti');
  }
  return input;
}

/** Legacy fixture categories choose an explicitly approximate representative year. */
export async function setConstructionAge(page, value, interact) {
  const offsets = {'10 évnél fiatalabb':5, '10–30 év közötti':20, '31–40 év közötti':35, '41–50 év közötti':45, 'Több mint 50 éves':60};
  const year = value ? Math.max(1950, new Date().getUTCFullYear() - offsets[value]) : null;
  assert.ok(!value || Number.isInteger(year), 'Use a known legacy age fixture or the concrete year helper');
  return setConstructionYear(page, year, interact);
}

export async function assertConstructionYearSlider(page, interact) {
  const input = await editorField(page, '#f-constructionYear', interact), saved = await input.inputValue(), precise = await page.locator('#f-constructionYearExact').isChecked();
  const currentYear = new Date().getUTCFullYear(), ticks = [];
  for (let year = 1950; year <= currentYear; year += 10) ticks.push(String(year));
  if (!ticks.includes(String(currentYear))) ticks.push(String(currentYear));
  assert.deepEqual(await page.locator('.construction-year-scale span').allTextContents(), ticks, 'The year scale labels decades and the current year once');
  const rectangles=await page.locator('.construction-year-scale span').evaluateAll(elements=>elements.map(element=>{const box=element.getBoundingClientRect();return {left:box.left,right:box.right,top:box.top,bottom:box.bottom};}));
  for(let i=0;i<rectangles.length;i++){assert.ok(rectangles[i].right>rectangles[i].left&&rectangles[i].bottom>rectangles[i].top,'Every requested tick label is visible');for(let j=i+1;j<rectangles.length;j++)assert.ok(Math.min(rectangles[i].right,rectangles[j].right)-Math.max(rectangles[i].left,rectangles[j].left)<=1||Math.min(rectangles[i].bottom,rectangles[j].bottom)-Math.max(rectangles[i].top,rectangles[j].top)<=1,'Decade and current-year labels do not overlap');}

  assert.equal(await page.locator('#constructionYear-value').evaluate(element => getComputedStyle(element).textAlign), 'center');
  const slider=page.locator('#f-constructionYear-slider');await slider.focus();await slider.press('Home');
  for(let index=1;index<=10;index++){
    await slider.press('ArrowRight');assert.equal(await slider.inputValue(),String(index),'Every early-year point keeps its native slider position');assert.equal(await input.inputValue(),'1950');assert.equal(await page.locator('#constructionYear-value').innerText(),'1950 vagy az előtti');assert.equal(await page.locator('#f-constructionYearExact').isDisabled(),true);
  }
  await slider.press('ArrowRight');assert.equal(await input.inputValue(),'1951');assert.equal(await page.locator('#f-constructionYearExact').isDisabled(),false);
  assert.deepEqual(await slider.evaluate(element=>({style:getComputedStyle(element).outlineStyle,color:getComputedStyle(element).outlineColor})),{style:'solid',color:'rgb(82, 118, 91)'},'Keyboard year selection retains a clear green focus indication');
  await press(page,slider,interact);assert.equal(await slider.evaluate(element=>getComputedStyle(element).outlineStyle),'none','Pointer year selection does not draw a frame around the slider');
  for (const [year, exact] of [[null,false],[1950,false],[currentYear - 5,false],[currentYear - 5,true],[currentYear,false]]) await setConstructionYear(page, year, interact, {exact});
  await setConstructionYear(page, saved, interact, {exact: precise});
}

export async function setAtticPreference(page, value, interact) {
  await editorStep(page, 3, interact);
  const backing = page.locator('#f-atticPreference');
  const choice = value ? page.locator(value === 'only' ? '#f-atticOnly' : '#f-atticExclude') : backing;
  for (const [id, wanted] of [['f-atticOnly', value === 'only'], ['f-atticExclude', value === 'exclude']]) {
    const checkbox = page.locator('#' + id);
    assert.equal(await checkbox.getAttribute('type'), 'checkbox');
    if (await checkbox.isChecked() !== wanted) await press(page, page.locator('label').filter({has: checkbox}), interact);
  }
  assert.equal(await backing.inputValue(), value || '');
  assert.equal(await page.locator('#f-atticOnly:checked,#f-atticExclude:checked').count(), value ? 1 : 0, 'Attic inclusion and exclusion remain mutually exclusive');
  assert.equal(await page.locator('#floors-group #f-atticOnly').count(), 1, 'Attic remains available alongside the drawn multi-floor selector');
  assert.equal(await page.locator('#floors-group input[type="radio"]').count(), 0, 'No extra no-restriction radio occupies the floor section');
  return choice;
}

/** The illustrated search controls are clicked on their visible labels, not their clipped native backing input. */
export async function setSearchFloor(page, value, checked = true, interact) {
  const input = await editorField(page, `input[name="floors"][value="${value}"]`, interact);
  if (await input.isChecked() !== checked) await press(page, page.locator('label[data-search-floor-row]').filter({has: input}), interact);
  assert.equal(await input.isChecked(), checked);return input;
}
export async function setSearchAmenity(page, name, checked = true, interact) {
  const input = await editorField(page, '#f-' + name, interact);
  if (await input.isChecked() !== checked) await press(page, page.locator(`label.amenity-toggle-card[for="f-${name}"]`), interact);
  assert.equal(await input.isChecked(), checked);return input;
}

/** Illustrated buyer heating controls are operated through their visible labels. */
export async function setHeatingRequirement(page, value, checked = true, interact) {
  const choice = await editorField(page, `input[name="heatingTypes"][value="${value}"]`, interact);
  if (await choice.isChecked() !== checked) await press(page, page.locator('label').filter({has: choice}), interact);
  assert.equal(await choice.isChecked(), checked);
}

/** Compact selected city, privacy dependencies and address field removal are shared by owned/guest sellers. */
export async function assertAddressPrivacyControls(page, interact, {city = 'Debrecen', locationId = 'city:Debrecen'} = {}) {
  const index=await editorTopic(page, 'location', interact);
  assert.equal(await page.locator(`#editor-step-button-${index}`).getAttribute('aria-label'), 'Helyszín');
  assert.equal(await page.locator('#f-postalCode').getAttribute('type'), 'hidden', 'Postcode metadata is not an extra user-entry task');assert.equal(await page.locator('label[for="f-postalCode"]').count(), 0);
  assert.equal(await page.locator('#property-location-edit').isVisible(), true);
  assert.equal(await page.locator('#location-input').isVisible(), false, 'A selected seller city has a compact editable caption');
  assert.equal(await page.locator('#property-street-edit').isVisible(), true, 'A completed street has the same compact edit control as the selected city');
  assert.equal(await page.locator('#f-street').isVisible(), false);
  const addressGeometry=await page.locator('#f-houseNumber').evaluate(input=>({input:input.getBoundingClientRect().left,label:document.querySelector('label[for="f-houseNumber"]').getBoundingClientRect().left}));
  assert.ok(Math.abs(addressGeometry.input-addressGeometry.label)<=1,'The house-number label is aligned with the other field labels');
  const street = page.locator('#f-hideStreet'), house = page.locator('#f-hideHouseNumber');
  assert.equal(await street.isChecked(), false);assert.equal(await house.isChecked(), false);assert.equal(await house.isVisible(), true, 'A visible street offers an independent house-number privacy choice');
  assert.equal((await street.evaluate(input=>input.labels[0].textContent)).trim(),'Elrejtés');assert.equal((await house.evaluate(input=>input.labels[0].textContent)).trim(),'Elrejtés');
  await street.check();assert.equal(await house.isChecked(), true);assert.equal(await house.isEnabled(), true, 'Hiding the street also hides its house number');assert.equal(await house.isVisible(), false);
  await street.uncheck();assert.equal(await house.isVisible(),true);assert.equal(await house.isChecked(),true,'Revealing the street preserves the house-number privacy choice');
  await house.uncheck();assert.equal(await house.isChecked(), false);assert.equal(await street.isChecked(), false);
  await house.check();assert.equal(await street.isChecked(),false,'The number can be hidden while the street stays public');
  await street.check();assert.equal(await house.isChecked(), true);assert.equal(await house.isVisible(),false);
  const streetBefore = await page.locator('#f-street').inputValue(), numberBefore = await page.locator('#f-houseNumber').inputValue();
  await press(page, page.locator('#property-location-edit'), interact);
  assert.equal(await page.locator('#location-input').isVisible(), true);
  assert.equal(await page.locator('#f-street').inputValue(), streetBefore);assert.equal(await page.locator('#f-houseNumber').inputValue(), numberBefore, 'Opening city editing does not discard the current address');
  await page.locator('#location-input').fill(city);await press(page, page.locator('[data-location-id="' + locationId + '"]'), interact);
  assert.equal(await page.locator('#location-input').isVisible(), false);
}

/** Illustrated cycling controls preserve No versus unknown without a hidden default. */
export async function assertNullableAmenities(page, interact) {
  for (const name of ['balcony', 'airConditioning', 'privateGarden', 'insulated', 'solarPanels']) {
    const input = await editorField(page, '#f-' + name, interact), before = await input.inputValue(), card = page.locator(`[data-amenity-cycle="${name}"]`);
    assert.equal(await input.getAttribute('type'), 'hidden');assert.equal(await card.count(), 1);
    assert.equal(await page.locator(`input[type="radio"][name="${name}"]`).count(), 0);
    await setAttributeChoice(page, name, '', interact);
    for (const [value, text] of [['true','Van'],['false','Nincs'],['','Nincs megadva']]) {
      await press(page, card, interact);assert.equal(await input.inputValue(), value);assert.equal((await page.locator(`#${name}-state`).innerText()).trim(), text);
      const state = await page.locator(`#${name}-state`).evaluate(element => ({background:getComputedStyle(element).backgroundColor,icon:element.querySelector('svg')?getComputedStyle(element.querySelector('svg')).color:null}));
      if(value===''){assert.notEqual(state.background,'rgb(255, 255, 255)');assert.equal(state.icon,null);}else{assert.equal(state.background,'rgb(255, 255, 255)');const channels=(state.icon?.match(/\d+/g)||[]).slice(0,3).map(Number);assert.equal(channels.length,3);assert.ok(value==='true'?channels[1]>channels[0]&&channels[1]>channels[2]:channels[0]>channels[1]&&channels[0]>channels[2],'The present/absent icon has its green/red state color');}

    }
    await setAttributeChoice(page, name, before, interact);
  }
  for (const names of [['balcony','airConditioning','privateGarden'],['insulated','solarPanels']]) {
    await editorField(page,'#f-'+names[0],interact);
    const boxes = await page.locator(names.map(name=>`[data-amenity-cycle="${name}"]`).join(',')).evaluateAll(cards=>cards.map(card=>{const box=card.getBoundingClientRect();return {left:box.left,right:box.right,top:box.top,width:box.width};}));
    assert.equal(boxes.length,names.length);assert.ok(boxes.every(box=>Math.abs(box.top-boxes[0].top)<=1),'Related amenity cards share one row even on mobile');assert.ok(boxes.every((box,index)=>index===0||box.left>=boxes[index-1].right-1),'The amenity cards fit without overlapping');
  }
}

/** A buyer deliberately enables the alternate displayed budget, with required visible input. */
export async function assertSearchBudgetFields(page, interact) {
 const maximum = await editorField(page, '#f-maxPrice', interact), publicMaximum = page.locator('#f-publicMaxPrice'),hide=page.locator('#f-hideMaxPrice');
 assert.equal(await maximum.evaluate(input => input.required), true);assert.equal(await hide.isChecked(),false);
 assert.equal(await page.locator('#public-max-price-field').isVisible(),false);assert.equal(await publicMaximum.isEnabled(),false);assert.equal(await page.locator('#maxPrice-lock').isVisible(),false);
 assert.equal(await page.locator('#maxPrice-help,#publicMaxPrice-help').count(),0,'The former explanatory paragraphs no longer occupy the budget topic');
 assert.doesNotMatch(await page.locator('label[for="f-maxPrice"]').innerText(), /Privát/);assert.equal((await hide.evaluate(input=>input.labels[0].textContent)).trim(),'Elrejtés');
 await hide.check();assert.equal(await publicMaximum.isEnabled(),true);assert.equal(await publicMaximum.evaluate(input=>input.required),true);assert.equal(await page.locator('#maxPrice-lock').isVisible(),true);
 assert.match(await page.locator('label[for="f-publicMaxPrice"]').innerText(),/Megjelenített maximum\s+\(millió Ft\)/);
 const privateBox = await maximum.boundingBox(), publicBox = await publicMaximum.boundingBox();assert.ok(privateBox && publicBox && publicBox.y >= privateBox.y + privateBox.height, 'The public maximum remains directly below the private maximum at every viewport');assert.ok(Math.abs(publicBox.x-privateBox.x)<=1&&Math.abs(publicBox.width-privateBox.width)<=1,'The displayed budget stays in the same right-hand column as the private maximum on every viewport');for(const id of ['f-maxPrice','f-publicMaxPrice']){const tail=await page.locator('label[for="'+id+'"] .budget-label-tail').evaluate(tail=>{const range=document.createRange();range.selectNodeContents(tail.firstChild);const unit=range.getBoundingClientRect(),star=tail.querySelector('.required-marker').getBoundingClientRect();return {nowrap:getComputedStyle(tail).whiteSpace,overlap:star.top<unit.bottom&&star.bottom>unit.top,after:star.left>=unit.right-1};});assert.equal(tail.nowrap,'nowrap');assert.ok(tail.overlap&&tail.after,'The required marker shares the unit text line instead of wrapping alone');if(id==='f-publicMaxPrice')assert.ok(await page.locator('label[for="'+id+'"]').evaluate(label=>{const walker=document.createTreeWalker(label,NodeFilter.SHOW_TEXT),tops=[];let node;while(node=walker.nextNode()){if(!node.textContent.trim()||node.parentElement.closest('.required-marker,.sr-only'))continue;const range=document.createRange();range.selectNodeContents(node);for(const box of range.getClientRects())if(box.width>0)tops.push(Math.round(box.top));}return new Set(tops).size<=2;}),'The displayed maximum caption occupies at most two lines');}
}

/** The connected building rows stay usable, with cumulative height fill and one exact floor. */
export async function assertBuildingSelectors(page, interact) {
  await editorStep(page, 3, interact);
  const floorBefore = await page.locator('#f-floor').inputValue(), heightBefore = await page.locator('#f-buildingFloors').inputValue();
  const rows = name => page.locator(`.building-floor-row[data-building-number="${name}"]`);
  const values = name => rows(name).evaluateAll(buttons => buttons.map(button => button.dataset.buildingNumberValue));
  assert.deepEqual((await values('floor')).sort(), ['-1', '0', '0.5', '1', '2', '3', '4', '5', '6', '7', '8', 'other'].sort());
  assert.deepEqual((await values('buildingFloors')).sort(), ['0', '1', '2', '3', '4', '5', '6', '7', '8', 'other'].sort());
  assert.equal(await page.locator('.building-selector-height .building-stack').evaluate(element=>getComputedStyle(element).borderLeftStyle),'dashed','Building height uses a dashed outline');
  assert.equal(await page.locator('.building-selector-floor .building-stack').evaluate(element=>getComputedStyle(element).borderLeftStyle),'solid','The exact floor is drawn within a solid building');
  assert.equal(await page.locator('.building-selector-height .building-stack').evaluate(element=>getComputedStyle(element).borderBottomStyle),'solid','Only the sides and upper outline are dashed');
  assert.equal(await page.locator('.building-selector-roof svg').count(),2,'Both buildings have a drawn roof');
  assert.equal(await page.locator('.building-selector .building-ground-tree').count(),6,'Both diagrams illustrate the ground level with trees');
  const surfaceBounds=await page.locator('.building-ground-line').evaluateAll(lines=>lines.map(line=>{const surface=line.getBoundingClientRect(),column=line.closest('.numbered-building-group').getBoundingClientRect();return {left:surface.left,right:surface.right,columnLeft:column.left,columnRight:column.right};}));
  assert.ok(surfaceBounds.every(box=>box.left>=box.columnLeft-1&&box.right<=box.columnRight+1),'Surface lines and trees have reserved side gutters, including beside the tablet sidebar');
  const ground=await page.locator('.building-selector-floor .building-ground-level').boundingBox(),basement=await rows('floor').filter({hasText:'Szuterén'}).boundingBox();
  assert.ok(ground&&basement&&basement.y>=ground.y+ground.height-1,'The basement sits below the surface line');
  if(page.viewportSize().width>720){const heightGround=await page.locator('.building-selector-height .building-ground-level').boundingBox();assert.ok(heightGround&&Math.abs(heightGround.y-ground.y)<=1,'Side-by-side diagrams share one ground level');}
  for (const name of ['floor', 'buildingFloors']) {
    const boxes = await rows(name).evaluateAll(buttons => buttons.map(button => {const box = button.getBoundingClientRect(); return {value:button.dataset.buildingNumberValue, tag:button.tagName, left:box.left, top:box.top, right:box.right, bottom:box.bottom, width:box.width, text:button.innerText};}));
    assert.ok(boxes.every(box => box.tag === 'BUTTON' && box.width > 50 && box.bottom - box.top >= 24), 'Every drawn floor is a real, readable click target');
    const top = boxes.find(box => box.value === 'other');assert.match(top.text, /egyéb/iu);assert.doesNotMatch(top.text, /11\./);
    assert.ok(boxes.filter(box => box.value !== 'other').every(box => box.top >= top.bottom - 1), 'Other is the top storey of the building');
  }
  await setSellerFloor(page, '2', interact);
  assert.equal(await page.locator('.building-floor-row[data-building-number="floor"][aria-pressed="true"]').count(), 1);
  await setBuildingFloors(page, '4', interact);
  const filled = async () => rows('buildingFloors').evaluateAll(buttons => buttons.filter(button => button.dataset.filled === 'true').map(button => button.dataset.buildingNumberValue));
  assert.deepEqual((await filled()).sort(), ['0', '1', '2', '3', '4'].sort(), 'Height selection fills each storey from the ground to the selected level');
  await press(page, page.locator('.building-floor-row[data-building-number="buildingFloors"][data-building-number-value="4"]'), interact);
  assert.equal(await page.locator('#f-buildingFloors').inputValue(), '');assert.deepEqual(await filled(), [], 'Repeating the selected height clears the whole fill');
  await setBuildingFloors(page, '6', interact);assert.deepEqual((await filled()).sort(), ['0', '1', '2', '3', '4', '5', '6'].sort());
  const third = page.locator('.building-floor-row[data-building-number="floor"][data-building-number-value="3"]');await third.focus();await third.press('Space');assert.equal(await page.locator('#f-floor').inputValue(), '3', 'The building supports keyboard selection as well as touch');
  await third.press('Space');assert.equal(await page.locator('#f-floor').inputValue(), '', 'Repeating the same floor clears its selection');
  await setSellerFloor(page, '12', interact);assert.equal(await page.locator('#f-floorOther').isVisible(), true);assert.equal(await page.locator('#f-floorOther').inputValue(), '12');
  await setSellerFloor(page, floorBefore, interact);await setBuildingFloors(page, heightBefore, interact);
}

// Storage/focus refresh can replace the form; inspect only the current connected DOM.
async function liveEditorNavigation(page) {
 for(let attempt=0;attempt<20;attempt++){
  const proof=await page.evaluate(()=>{
   const form=document.getElementById('entity-form'),nav=document.getElementById('editor-navigation'),content=form?.querySelector('.editor-content'),section=form?.querySelector('.editor-step:not([hidden])'),header=content?.querySelector('#editor-header');
   if(!form?.isConnected||!nav?.isConnected||!content?.isConnected||!section?.isConnected||!header?.isConnected)return null;
   const rect=element=>{const b=element.getBoundingClientRect();return{left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:b.width,height:b.height,position:getComputedStyle(element).position};};
   const visible=element=>element.getClientRects().length>0&&getComputedStyle(element).visibility!=='hidden';
   const viewport={left:visualViewport?.offsetLeft||0,top:visualViewport?.offsetTop||0,width:visualViewport?.width||innerWidth,height:visualViewport?.height||innerHeight};
   const heading=header.querySelector('h2'),reference=document.getElementById(document.getElementById('f-price')?'editor-heading-0':'editor-heading-1'),modalClose=form.closest('.modal')?.querySelector('.modal-close');
   return {mobile:innerWidth<=720,viewport,form:{...rect(form),client:form.clientWidth,scroll:form.scrollWidth},nav:{...rect(nav),background:getComputedStyle(nav).backgroundColor},content:rect(content),section:rect(section),
    header:{...rect(header),hasHeading:!!heading&&content.contains(heading),heading:heading?rect(heading):null,topActionInside:!!header.querySelector('.editor-navigation-top'),eyebrows:form.querySelectorAll('.eyebrow').length},
    modalClose:modalClose&&visible(modalClose)?rect(modalClose):null,
    topics:[...nav.querySelectorAll('[data-action="editor-step"]')].map(button=>{const box=rect(button),top=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);return{...box,hit:button===top||button.contains(top)};}),
    headings:[...section.querySelectorAll('h3,legend,label')].filter(element=>visible(element)&&!element.classList.contains('editor-topic-anchor')).map(element=>({tag:element.tagName,text:element.textContent.trim(),size:parseFloat(getComputedStyle(element).fontSize),weight:Number(getComputedStyle(element).fontWeight)})),
    referenceHeadingSize:parseFloat(getComputedStyle(reference).fontSize),
    actions:['top','bottom'].map(where=>{const group=form.querySelector('.editor-navigation-'+where);return group?{...rect(group),buttons:[...group.querySelectorAll('button')].filter(button=>button.offsetParent!==null).map(button=>({id:button.id,disabled:button.disabled,...rect(button)}))}:null;})};
  });
  if(proof&&proof.nav.position!=='')return proof;
  if(attempt<19)await page.waitForTimeout(50);
 }
 assert.fail('The current responsive navigation, content header and both action groups must mount within one second');
}

function assertMobileMenu(proof){
 const {nav,viewport,topics}=proof,bottom=viewport.top+viewport.height,right=viewport.left+viewport.width;
 assert.equal(nav.position,'fixed','Mobile topics belong in one fixed bottom strip');
 assert.ok(nav.left>=viewport.left-1&&nav.right<=right+1&&nav.top>=viewport.top&&nav.bottom<=bottom+1,'The compact menu must fit the visible viewport: '+JSON.stringify({nav,viewport}));
 assert.ok(Math.abs(nav.bottom-bottom)<=2,'The menu must follow the visible viewport bottom, including the keyboard');
 assert.ok(nav.height<=80,'Six mobile topics must use a compact strip, including safe-area padding');
 for(let i=0;i<topics.length;i++){
  const topic=topics[i];assert.ok(topic.top>=nav.top-1&&topic.bottom<=nav.bottom+1&&topic.left>=nav.left-1&&topic.right<=nav.right+1,'Every mobile topic must fit the compact strip');
  if(i)assert.ok(Math.abs(topic.top-topics[0].top)<=1&&topic.left>=topics[i-1].right-1,'All six topics share one horizontal row');
  assert.equal(topic.hit,true,'Every mobile topic must remain directly clickable');
 }
}

async function revealEditorControl(page,locator){
 await locator.scrollIntoViewIfNeeded();
 await locator.evaluate(async element=>{
  const host=element.closest('.modal')||document.scrollingElement,nav=document.getElementById('editor-navigation'),viewportTop=visualViewport?.offsetTop||0;
  let limit=viewportTop+(visualViewport?.height||innerHeight);
  if(nav&&getComputedStyle(nav).position==='fixed')limit=Math.min(limit,nav.getBoundingClientRect().top);
  const box=element.getBoundingClientRect();
  if(box.bottom>limit-8)host.scrollBy({top:box.bottom-limit+8,behavior:'instant'});
  else if(box.top<viewportTop+8)host.scrollBy({top:box.top-viewportTop-8,behavior:'instant'});
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 });
 return locator.evaluate(element=>{
  const box=element.getBoundingClientRect(),top=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2),nav=document.getElementById('editor-navigation'),viewportTop=visualViewport?.offsetTop||0;
  const limit=nav&&getComputedStyle(nav).position==='fixed'?nav.getBoundingClientRect().top:viewportTop+(visualViewport?.height||innerHeight);
  return box.top>=viewportTop-1&&box.bottom<=limit+1&&(element===top||element.contains(top));
 });
}

/** Desktop uses a left panel; mobile fixes only compact topics, keeping actions in flow. */
export async function assertEditorNavigation(page,{scroll=false,lastField=false}={}) {
 const original=await page.evaluate(()=>{const host=document.getElementById('entity-form')?.closest('.modal')||document.scrollingElement;return host.scrollTop;});
 const proof=await liveEditorNavigation(page);
 assert.ok(proof.form.scroll<=proof.form.client+1,'Responsive topics and content must fit without horizontal scrolling');
 assert.ok(proof.header.hasHeading&&proof.header.eyebrows===0,'The main heading belongs only to the content column without a redundant entity-type eyebrow');
 assert.ok(proof.header.left>=proof.content.left-1&&proof.header.right<=proof.content.right+1,'The main heading must stay above the content, not above the topic menu');
 assert.equal(proof.header.topActionInside,true,'The upper action row belongs inside the main heading row');
 const headerAction=proof.actions[0]?.buttons.at(-1),heading=proof.header.heading;assert.ok(headerAction&&heading&&headerAction.left>=heading.right-1,'The upper primary action sits beside the main heading');assert.ok(headerAction.top<heading.bottom&&headerAction.bottom>heading.top,'The heading and upper primary action share a vertical row on every viewport');
 if(proof.modalClose)for(const button of proof.actions[0].buttons){const overlapWidth=Math.min(button.right,proof.modalClose.right)-Math.max(button.left,proof.modalClose.left),overlapHeight=Math.min(button.bottom,proof.modalClose.bottom)-Math.max(button.top,proof.modalClose.top);assert.ok(overlapWidth<=0||overlapHeight<=0,'The modal close control must not cover any part of the upper Next/Save/Back buttons: '+JSON.stringify({button,close:proof.modalClose}));}
 assert.equal(proof.topics.length,6);
 const seller=await page.locator('#f-price').count()>0;
 assert.deepEqual(await page.locator('.editor-progress [data-action="editor-step"]').evaluateAll(buttons=>buttons.slice(0,2).map(button=>button.getAttribute('aria-label'))),seller?['Ingatlan típusa','Helyszín']:['Helyszín','Ingatlan típusa'],'Seller type precedes location; buyer location still precedes type');
 if(proof.mobile)assertMobileMenu(proof);
 else{
  assert.ok(!['fixed','sticky'].includes(proof.nav.position),'Desktop topics remain in a separate left panel');
  assert.ok(proof.nav.right<=proof.content.left-1,'The topic panel must be separated from the form content');
  assert.ok(!['transparent','rgba(0, 0, 0, 0)'].includes(proof.nav.background),'The left-side topic panel needs its own visible background');
  for(let index=1;index<proof.topics.length;index++)assert.ok(proof.topics[index].top>=proof.topics[index-1].bottom-1,'Each desktop topic occupies its own vertical row');
 }
 assert.ok(proof.content.width>=140,'The form content must retain a usable width');
 assert.ok(proof.actions.every(Boolean),'Both top and bottom action groups are required');
 for(const group of proof.actions){
  assert.ok(!['fixed','sticky'].includes(group.position),'Previous/Next/Save controls must follow normal document flow');
  assert.ok(group.left>=proof.content.left-1&&group.right<=proof.content.right+1,'Action groups must stay within the form column');
  assert.ok(group.buttons.length>=1,'The current screen needs an actionable navigation button at both ends');
  for(const button of group.buttons)assert.ok(button.left>=group.left-1&&button.right<=group.right+1,'Action buttons must not overflow their column');
  assert.ok(Math.abs(group.buttons.at(-1).right-group.right)<=2,'The primary action is aligned to the right');
 }
 assert.ok(proof.actions[0].bottom<=proof.section.top+1,'Top actions must precede the current fields');
 assert.ok(proof.actions[1].top>=proof.section.bottom-1,'Bottom actions must follow the current fields');
 const editing=await page.locator('#entity-form').getAttribute('data-editing')==='true';
 for(const name of ['next','back','save']){
  const bottom=page.locator('#editor-'+name),top=page.locator('#editor-'+name+'-top');
  assert.equal(await top.count(),1);assert.equal(await bottom.count(),1);
  const bottomVisible=await bottom.isVisible(),topVisible=await top.isVisible();
  assert.equal(topVisible,editing&&name==='save'?true:editing&&name==='next'?false:bottomVisible,
   editing?'Existing profiles retain top Save on every topic while lower navigation follows the current topic':`Both ${name} actions must reflect the same creation topic state`);
  if(topVisible&&bottomVisible)assert.equal(await top.isEnabled(),await bottom.isEnabled());
  if(editing&&name==='save')assert.equal((await top.innerText()).trim(),'Mentés');
 }
 assert.equal(await page.locator('#editor-step-status').count(),0,'The redundant X-of-Y sentence must be absent');
 assert.doesNotMatch(await page.locator('#entity-form').innerText(),/Később folytatom|Csak azt jelöld meg, ami fontos/);
 await assertRequiredFieldLabels(page);
 const index=await page.locator('.editor-step:visible').getAttribute('data-editor-step');
 if(index==='5'&&await page.locator('#f-maxPrice').count())assert.equal((await page.locator('label[for="f-title"]').innerText()).trim(),'Keresés címe (ez fog megjelenni az ingatlan-tulajdonosoknak)');
 if(index==='2'){
  const titles=proof.headings.filter(heading=>heading.tag==='H3');
  assert.deepEqual(titles.map(heading=>heading.text),['Ár','Méret'],'Price and size have separate visible section headings');
  for(const title of titles)assert.equal(title.size,proof.referenceHeadingSize,'Price/size headings retain the established topic-title size');
 }else if(index==='3'){
  assert.ok(!proof.headings.some(heading=>heading.text==='Ingatlanjellemzők'),'The generic attribute title must not compete with its subsections');
  const expected=['Állapot','Építés éve','Kilátás','Falazat','Belmagasság'];
  if(await page.locator('#f-type').inputValue()!=='Ház')expected.splice(1,0,await page.locator('#f-constructionYear').count()?'Emelet':'Mely emelet');
  for(const label of expected){const heading=proof.headings.find(heading=>heading.text.startsWith(label));assert.ok(heading,`The ${label} subsection must retain its accessible label`);assert.equal(heading.size,proof.referenceHeadingSize,`${label} uses the topic-heading size`);}
 }else if(index==='4'){
  assert.equal(await page.locator('#editor-heading-4').evaluate(element=>element.classList.contains('editor-topic-anchor')),true,'The generic comfort title is only a validation focus anchor');
  const comfort=proof.headings.find(heading=>heading.text==='Kényelem');assert.ok(comfort,'Comfort options have their own subsection');assert.equal(comfort.size,proof.referenceHeadingSize);
  if(await page.locator('#f-airConditioning').getAttribute('type')==='checkbox')for(const [name,label]of [['balcony','Erkély'],['airConditioning','Légkondi'],['privateGarden','Saját kert']])if(await page.locator('#f-'+name).isVisible())assert.equal((await page.locator('label:has(#f-'+name+')').innerText()).trim(),label);
 }
 if(scroll&&proof.mobile){
  for(const fraction of [0,.5,1]){
   await page.evaluate(async fraction=>{const host=document.getElementById('entity-form')?.closest('.modal')||document.scrollingElement;host.scrollTo({top:(host.scrollHeight-host.clientHeight)*fraction,behavior:'instant'});await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));},fraction);
   assertMobileMenu(await liveEditorNavigation(page));
  }
 }
 if(scroll){
  for(const selector of ['.editor-navigation-top','.editor-navigation-bottom']){
   const button=page.locator(selector+' button:visible:not(:disabled)').last();
   assert.equal(await revealEditorControl(page,button),true,'Both normal-flow primary actions must be reachable and directly clickable above the menu');
  }
 }
 if(lastField){
  const field=page.locator('.editor-step:visible input:not([type="hidden"]):visible,.editor-step:visible select:visible,.editor-step:visible textarea:visible,.editor-step:visible button:visible').last();
  assert.equal(await revealEditorControl(page,field),true,'The last field must remain unobscured by navigation');
 }
 if(scroll||lastField)await page.evaluate(top=>{const host=document.getElementById('entity-form')?.closest('.modal')||document.scrollingElement;host.scrollTo({top,behavior:'instant'});},original);
}

/** Required fields are marked beside their accessible caption; optional labels stay clean. */
export async function assertRequiredFieldLabels(page){
 const proof=await page.locator('#entity-form').evaluate(form=>{
  const section=form.querySelector('.editor-step:not([hidden])'),shown=element=>element.getClientRects().length>0&&getComputedStyle(element).display!=='none';
  const fields=[...section.querySelectorAll('input:not([type="hidden"]),select,textarea')].filter(control=>shown(control)&&!control.disabled);
  return {text:[...form.querySelectorAll('label,legend,h3')].map(element=>element.innerText).join(' '),mobile:innerWidth<=720,fields:fields.map(control=>{
   const label=control.labels?.[0]||form.querySelector('label[for="'+control.id+'"]'),marker=label?.querySelector('[data-required-for="'+control.id+'"]'),color=marker?getComputedStyle(marker).color:'';
   return{id:control.id,required:control.required||control.getAttribute('aria-required')==='true',kind:control.type,label:label?.innerText,marked:!!marker&&shown(marker)&&marker.textContent.includes('*'),color,font:parseFloat(getComputedStyle(control).fontSize),labelFont:label?parseFloat(getComputedStyle(label).fontSize):null};
  })};
 });
 assert.doesNotMatch(proof.text,/opcionális/iu,'Optional controls do not need a separate optional suffix');
 for(const field of proof.fields){
  if(field.required){assert.equal(field.marked,true,`Required ${field.id} needs an asterisk beside its label`);const color=field.color.match(/[\d.]+/g)?.map(Number)||[];assert.ok(color[0]>color[1]&&color[0]>color[2],`Required ${field.id} uses a red marker`);}
  if(!['checkbox','radio'].includes(field.kind)){assert.ok(field.font>=(proof.mobile?17:15),`The ${field.id} field text is comfortably readable`);if(field.labelFont!==null)assert.ok(field.labelFont>=13,`The ${field.id} caption is comfortably readable`);}
 }
 if(await page.locator('#editor-step-'+await editorTopicIndex(page,'type')).isVisible()){
  const marker=page.locator('#required-f-type');assert.equal(await marker.isVisible(),true,'The custom required type group also carries a required marker');
 }
}

/** Single-select move-in illustrations can each be cleared by a repeated click. */
export async function assertMoveInChoices(page,interact){
 const input=await editorField(page,'#f-moveIn',interact),before=await input.inputValue(),cards=page.locator('[data-attribute-name="moveIn"]');
 assert.equal(await input.getAttribute('type'),'hidden');assert.equal(await cards.count(),4);
 // Each card also contains a separate selection-check SVG; count its illustration only.
 const illustrations=cards.locator('.attribute-card-illustration > svg');assert.equal(await illustrations.count(),4);
 assert.equal(new Set(await illustrations.evaluateAll(elements=>elements.map(element=>element.innerHTML))).size,4,'Every moving option has its own distinct illustration');
 for(const card of await cards.all())assert.equal(await card.locator('.attribute-card-illustration > svg').count(),1,'Each of the four choices owns exactly one illustration');
 assert.deepEqual(await cards.evaluateAll(elements=>elements.map(element=>element.dataset.attributeValue)),['Rugalmas','Azonnal','3 hónapon belül','6 hónapon belül']);
 for(const value of ['Rugalmas','Azonnal','3 hónapon belül','6 hónapon belül']){
  await setAttributeChoice(page,'moveIn',value,interact);const card=page.locator('[data-attribute-name="moveIn"][data-attribute-value="'+value+'"]');
  assert.equal(await page.locator('[data-attribute-name="moveIn"][aria-pressed="true"]').count(),1);
  await press(page,card,interact);assert.equal(await input.inputValue(),'');assert.equal(await page.locator('[data-attribute-name="moveIn"][aria-pressed="true"]').count(),0);
 }
 if(before)await setAttributeChoice(page,'moveIn',before,interact);
}

/** Common obfuscated contacts are refused before saving, and correction clears the warning. */
export async function assertDescriptionPrivacy(page,interact){
 const input=await editorField(page,'#f-description',interact),before=await input.inputValue();
 for(const content of ['Elérsz a nulla hat húsz egy kettő három négy öt hat hét számon.','Írj ide: peter kukac pelda pont hu']){
  await input.fill(content);await press(page,page.locator('#editor-save'),interact);
  assert.equal(await page.locator('#entity-form').isVisible(),true,'Contact details must not pass the final save');
  assert.equal(await input.evaluate(element=>element.validity.customError),true);
  const warning=page.locator('#description-contact-warning');assert.equal(await warning.isVisible(),true);assert.match(await warning.innerText(),/Elérhetőséget nem adhatsz meg a leírásban/);
 }
 await input.fill(before);assert.equal(await input.evaluate(element=>element.checkValidity()),true,'Correcting the description removes its contact validation error');
 assert.equal(await page.locator('#description-contact-warning').isVisible(),false);
}

/** Resize events schedule layout work in rAF; measure only after that paint has settled. */
export async function settleEditorLayout(page){
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
}

/** A visual viewport signal exercises the real keyboard-offset CSS while layout height stays put. */
export async function installEditorViewportMock(context){
 await context.addInitScript(()=>{
  let keyboard=0;
  const viewport=new EventTarget();Object.defineProperties(viewport,{width:{get:()=>innerWidth},height:{get:()=>innerHeight-keyboard},offsetLeft:{get:()=>0},offsetTop:{get:()=>0},pageLeft:{get:()=>scrollX},pageTop:{get:()=>scrollY},scale:{get:()=>1}});
  Object.defineProperty(window,'visualViewport',{configurable:true,value:viewport});
  globalThis.__editorViewportTest={setKeyboard(height){keyboard=height;viewport.dispatchEvent(new Event('resize'));}};
 });
}

/** Menu follows keyboard and reduced viewport; normal-flow actions remain scrollably reachable. */
export async function assertKeyboardNavigation(page){
 const original=page.viewportSize();await page.locator('.editor-step:visible input:not([type="hidden"])').first().focus();
 try{
  await page.evaluate(async()=>{globalThis.__editorViewportTest.setKeyboard(250);await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
  await assertEditorNavigation(page,{scroll:true,lastField:true});
  await page.evaluate(async()=>{globalThis.__editorViewportTest.setKeyboard(0);await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
  await page.setViewportSize({width:original.width,height:Math.max(400,original.height-250)});await settleEditorLayout(page);await assertEditorNavigation(page,{scroll:true,lastField:true});
 }finally{await page.evaluate(()=>globalThis.__editorViewportTest?.setKeyboard(0));await page.setViewportSize(original);await settleEditorLayout(page);}
}

/** Set optional room bounds exclusively through the visible minus/plus controls. */
export async function fillRoomBound(page,name,value,interact){
 assert.ok(['minRooms','maxRooms'].includes(name));
 const input=await editorField(page,'#f-'+name,interact),target=value==null||value===''?null:Number(value);
 assert.ok(target===null||Number.isInteger(target)&&target>=1,'A new room preference starts at one and advances in whole rooms');
 for(let count=0;count<80;count++){
  const raw=await input.inputValue(),current=raw===''?null:Number(raw);
  if(current===target)return input;
  const direction=target===null||current!==null&&current>target?'down':'up';
  const button=page.locator('#f-'+name+'-'+direction);
  assert.equal(await revealEditorControl(page,button),true,'Room controls must remain directly reachable above the compact menu');
  await press(page,button,interact);
 }
 assert.fail('The visible room controls did not reach the requested preference');
}

/** Readouts have no editable number box; null, 1 and whole-step transitions round-trip. */
export async function assertRoomSteppers(page,interact){
 for(const name of ['minRooms','maxRooms']){
  const input=await editorField(page,'#f-'+name,interact),previous=await input.inputValue(),empty=name==='minRooms'?'Nincs minimum':'Nincs maximum';
  assert.equal(await input.getAttribute('type'),'hidden','Room bounds are serialized without an editable input');
  const output=page.locator('#f-'+name+'-value'),up=page.locator('#f-'+name+'-up'),down=page.locator('#f-'+name+'-down');
  assert.equal(await output.evaluate(element=>element.tagName),'OUTPUT');assert.equal(await output.getAttribute('contenteditable'),null);
  await fillRoomBound(page,name,null,interact);assert.equal(await output.innerText(),empty);
  if(await down.isEnabled())await press(page,down,interact);assert.equal(await input.inputValue(),'','Minus at the unspecified bound stays unspecified');
  await press(page,up,interact);assert.equal(await input.inputValue(),'1');assert.match(await output.innerText(),/1/);
  await press(page,up,interact);assert.equal(await input.inputValue(),'2');
  await press(page,down,interact);assert.equal(await input.inputValue(),'1');
  await press(page,down,interact);assert.equal(await input.inputValue(),'');assert.equal(await output.innerText(),empty,'Decrementing one room removes the bound');
  const boxes=await page.evaluate(name=>['down','value','up'].map(suffix=>{const b=document.getElementById('f-'+name+'-'+suffix).getBoundingClientRect();return{left:b.left,right:b.right,top:b.top,bottom:b.bottom};}),name);
  assert.ok(boxes[0].right<=boxes[1].left+1&&boxes[1].right<=boxes[2].left+1,'Minus, readout and plus appear from left to right');
  await fillRoomBound(page,name,previous,interact);assert.equal(await input.inputValue(),previous,'Room-bound testing preserves the original draft');
 }
}

export async function editorField(page, selector, interact) {
  const locator = page.locator(selector);
  const step = await locator.first().evaluate(element => {
    const section = element.closest('[data-editor-step]');
    return section ? Number(section.dataset.editorStep) : null;
  });
  if (step !== null) await editorStep(page, step, interact);
  if (selector === '#location-input' && !await locator.isVisible() && await page.locator('#property-location-edit').isVisible()) await press(page, page.locator('#property-location-edit'), interact);
  if (selector === '#f-street' && !await locator.isVisible() && await page.locator('#property-street-edit').isVisible()) await press(page, page.locator('#property-street-edit'), interact);
  return locator;
}

export async function editorSave(page, interact, {top = false} = {}) {
  await editorStep(page, 5, interact);
  await press(page, page.locator(top ? '#editor-save-top' : '#editor-save'), interact);
}

/** Use the same compact selected-place disclosure as mobile visitors. */
async function revealSelection(page, interact, landing) {
  const chips = page.locator(landing ? '#landing-location-chips' : '#location-chips');
  const toggle = chips.locator('[data-location-selection-toggle]');
  const opened = await toggle.isVisible() && await toggle.getAttribute('aria-expanded') !== 'true';
  if (opened) await press(page, toggle, interact);
  return {chips, toggle, opened};
}

export async function selectedLocationText(page, interact, {landing = false} = {}) {
  const {chips, toggle, opened} = await revealSelection(page, interact, landing);
  const text = await chips.innerText();
  if (opened) await toggle.press('Escape');
  return text;
}

export async function removeSelectedLocation(page, id, interact, {landing = false} = {}) {
  const {chips, toggle, opened} = await revealSelection(page, interact, landing);
  await press(page, chips.locator(`[data-remove-location="${id}"]`), interact);
  if (opened && await toggle.isVisible()) await toggle.press('Escape');
}
