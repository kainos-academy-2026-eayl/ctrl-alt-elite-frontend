import { showAnimal } from './animals/viewer';
import { createHombat } from './hombat/model';
import { createSwarm } from './hombat/swarm';

showAnimal(
  (detailed) => {
    const { model, body, pose } = createHombat(detailed);
    const { swarm, update } = createSwarm(detailed, body);
    model.add(swarm);
    return {
      model,
      pose(time, stride, walking, action, progress, frame) {
        pose(time, stride, walking, action, progress);
        update(
          frame.camera,
          frame.dt,
          walking,
          action === 'pet' || frame.pop !== null,
          frame.pop,
          frame.reducedMotion,
        );
      },
    };
  },
  {
    camera: [-4.3, 3.65, 10],
    target: [-0.1, 2.02, 0],
    height: 4.8,
    width: 4.9,
  },
);
