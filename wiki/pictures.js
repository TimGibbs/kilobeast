// Draws the wiki's creatures with the game's own models, so the pictures always match the game.
// Without 3D graphics the pages still work, and the empty frames are taken away.
import * as K from '../rules/index.js';
const frames = [...document.querySelectorAll('img[data-fam]')];
try {
    const { Stage } = await import('../shared/scene.js');
    const draw = (img) => { img.src = Stage.portrait(K.newBeast({ fam: img.dataset.fam, sub: img.dataset.sub, strain: 'crisp', seed: 7 })); };
    if (frames[0])
        draw(frames[0]); // fails here if there is no 3D
    const seen = new IntersectionObserver(l => { for (const e of l)
        if (e.isIntersecting) {
            seen.unobserve(e.target);
            draw(e.target);
        } }, { rootMargin: '300px' });
    frames.slice(1).forEach(f => seen.observe(f));
}
catch {
    document.body.classList.add('no-pictures');
}
