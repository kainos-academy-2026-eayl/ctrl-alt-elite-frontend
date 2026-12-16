import { showAnimal } from './animals/viewer';
import { createHorse } from './horse/model';

showAnimal(
  (detailed) => {
    const { horse, pose } = createHorse(detailed);
    return { model: horse, pose };
  },
  {
    camera: [-3.5, 2.94, 10],
    target: [-0.14, 1.54, 0],
    height: 3.84,
    width: 5.12,
  },
);
