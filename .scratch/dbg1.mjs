const { FlightModel } = await import('/home/user/fake/js/flight.js');
const fm = new FlightModel();
fm.pos.set(0,2000,0); fm.vel.set(0,0,280); fm.basis();
const dt=1/60, c={pitch:0,roll:0,yaw:0,throttle:0.75,ab:false,brake:false};
console.log('t   alt    V     α°    n     qbar   thr');
for(let i=0;i<=60*20;i++){
  fm.step(dt,c,{time:i*dt});
  if(i%120===0) console.log(
    (i*dt).toFixed(0).padStart(3),
    fm.pos.y.toFixed(0).padStart(6),
    fm.speed.toFixed(1).padStart(6),
    (fm.aoa*57.3).toFixed(1).padStart(5),
    fm.gLoad.toFixed(2).padStart(5),
    fm.qbar.toFixed(0).padStart(6),
    (fm.throttle*100).toFixed(0));
}
