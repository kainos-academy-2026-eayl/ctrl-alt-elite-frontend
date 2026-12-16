import { showAnimal } from './animals/viewer';
import { createWombat } from './wombat/model';

showAnimal(createWombat, {
  camera: [-7.8, 3.15, 9],
  target: [-0.1, 0.86, 0],
  height: 2.65,
  width: 4.55,
});
