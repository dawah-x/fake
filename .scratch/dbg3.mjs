const { FlightModel } = await import('/home/user/fake/js/flight.js');
const THREE = await import('/home/user/fake/vendor/three.module.js');
const dt = 1/60;
function trial(name, pushSec, throttle, totalSec){
  const fm = new FlightModel();
  fm.pos.set(0,4000,0); fm.vel.set(0,0,260);
  fm.quat.setFromAxisAngle(new THREE.Vector3(1,0,0), 0.5);
  fm.basis();
  for(let i=0;i<60*totalSec;i++){
    const t=i*dt;
    const c = {pitch: t<pushSec ? -0.5 : 0, roll:0, yaw:0, throttle, ab:false, brake:false};
    fm.step(dt,c,{time:t});
    if(i%180===0){
      const gamma=Math.asin(Math.max(-1,Math.min(1,fm.vel.y/fm.speed)))*57.3;
      console.log(name,'t='+t.toFixed(0),'V='+fm.speed.toFixed(0),'γ='+gamma.toFixed(0),'α='+(fm.aoa*57.3).toFixed(1),'alt='+fm.pos.y.toFixed(0));
    }
  }
  console.log(name,'FINAL V='+fm.speed.toFixed(0));
}
trial('push2s-0.2thr', 2, 0.2, 12);
trial('push3s-idle', 3, 0.0, 12);
