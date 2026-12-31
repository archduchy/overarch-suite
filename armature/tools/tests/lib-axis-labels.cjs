// For every test that has number fields on screen: no group of them without X, Y, Z, none cut off, each with a name (docs/120-axis.md).
// A part that adds fields calls `labelled(where)` with them shown; a group that is no axis group goes into SIZES, with a word why.
const J = JSON.stringify;
/** Boxes that stand side by side and are no axes: a width and a height are sizes; a key's speed and influence are about time. By their names. */
const SIZES = /^(width|height|speed|influence)\b/i;
module.exports = (h) => {
	/** What is wrong with the number fields that are shown now; [] when all is well. `seen` counts the axis fields it looked at. */
	const scan = () => h.js(`(()=>{const SIZES=${SIZES},bad=[],shown=(e)=>e.offsetParent!==null&&e.getBoundingClientRect().width>0,q='.num,input[type=number]';let seen=0;
		const what=(e)=>e.dataset.field??e.dataset.sceneField??e.dataset.shake??e.getAttribute('aria-label')??e.id??e.textContent;
		const groups=new Map();for(const e of document.querySelectorAll(q)){if(!shown(e))continue;const g=groups.get(e.parentElement)??[];g.push(e);groups.set(e.parentElement,g)}
		for(const g of groups.values()){if(g.length<2)continue;const letters=[];for(const e of g){const said=(e.getAttribute('aria-label')||e.closest('label')?.textContent||'').trim();if(!e.dataset.axis){if(!SIZES.test(said))bad.push('no letter: '+what(e)+' among '+g.map(what).join(' '));continue}
			if(!/Air$/.test(said))letters.push(e.dataset.axis)}if(new Set(letters).size!==letters.length)bad.push('twice the same letter: '+g.map(what).join(' '));if(letters.join('')!==[...letters].sort().join(''))bad.push('not in the order X, Y, Z: '+g.map(what).join(' '))}
		for(const e of document.querySelectorAll(q)){if(!shown(e))continue;const id=e.dataset.field??e.dataset.sceneField??'';if(/\\.(x|y|z|pitch|yaw|roll|forward|up|out)$|^(poi|position|orientation|rotation)\\.[xyz]$|^Body\\./.test(id)&&!e.dataset.axis)bad.push('an axis without a letter: '+id);
			if(!e.dataset.axis)continue;seen++;const letter=getComputedStyle(e,'::before').content.replace(/"/g,''),name=e.getAttribute('aria-label')??'';
			if(letter!==e.dataset.axis)bad.push('letter not drawn: '+what(e)+' '+letter);if(!new RegExp(' '+e.dataset.axis+'(, Air)?$').test(name)||name.length<5)bad.push('name: '+what(e)+' "'+name+'"');
			if(e.getAttribute('role')!=='spinbutton'||e.getAttribute('aria-valuetext')!==e.textContent)bad.push('not read out: '+what(e)+' '+e.getAttribute('aria-valuetext')+' / '+e.textContent);
			if(e.scrollWidth>e.clientWidth)bad.push('cut: '+what(e)+' '+e.textContent+' '+e.scrollWidth+'>'+e.clientWidth)}
		for(const r of document.querySelectorAll('.tl-row')){const right=r.getBoundingClientRect().right;for(const e of r.querySelectorAll('.num,.navb'))if(shown(e)&&e.getBoundingClientRect().right>right+.5)bad.push('out of its row: '+(e.dataset.field??e.dataset.nav+' '+e.dataset.id))}
		return {bad:bad.slice(0,12),n:bad.length,seen}})()`);
	/** Check what is shown; `least` = axis fields that must be there, so that an empty screen doesn't pass. */
	const labelled = async (where, least = 1) => { await h.nap(80); const r = await scan(); h.check(`${where}: every group of axis fields has its letters and names, nothing cut`, !r.n && r.seen >= least, J(r)); return r; };
	return { scan, labelled };
};
