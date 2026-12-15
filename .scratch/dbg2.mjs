const { FlightModel } = await import('/home/user/fake/js/flight.js');
const THREE = await import('/home/user/fake/vendor/three.module.js');
const dt = 1/60;
// A) full pull: peak G?
{
  const fm = new FlightModel();
  fm.pos.set(0,2000,0); fm.vel.set(0,0,280); fm.basis();
  let peak = 0;
  for (let i=0;i<60*8;i++){
    fm.step(dt,{pitch:1,roll:0,yaw:0,throttle:0.75,ab:false,brake:false},{time:i*dt});
    peak = Math.max(peak, fm.gLoad);
    if(i%120===0) console.log('pull t='+(i*dt).toFixed(0),'V='+fm.speed.toFixed(0),'n='+fm.gLoad.toFixed(1),'α='+(fm.aoa*57.3).toFixed(0),'alt='+fm.pos.y.toFixed(0));
  }
  console.log('PEAK G =', peak.toFixed(1));
}
// B) dive: attitude & speed
{
  const fm = new FlightModel();
  fm.pos.set(0,4000,0); fm.vel.set(0,0,260);
  fm.quat.setFromAxisAngle(new THREE.Vector3(1,0,0), 0.5);
  fm.basis();
  for (let i=0;i<60*6;i++){
    fm.step(dt,{pitch:0,roll:0,yaw:0,throttle:0.3,ab:false,brake:false},{time:i*dt});
    if(i%120===0){
      const gamma = Math.asin(Math.max(-1,Math.min(1,fm.vel.y/fm.speed)))*57.3;
      const pitchAng = Math.asin(Math.max(-1,Math.min(1,fm.fwd.y)))*57.3;
      console.log('dive t='+(i*dt).toFixed(0),'V='+fm.speed.toFixed(0),'γ='+gamma.toFixed(0),'pitch='+pitchAng.toFixed(0),'α='+(fm.aoa*57.3).toFixed(1),'alt='+fm.pos.y.toFixed(0));
    }
  }
}
