import test from 'node:test';
import assert from 'node:assert/strict';
import {offeredPlans,publicPlanPrice,withMonthlyPrice,yearlyFreeMonths} from '../src/lib/billing/public-pricing.ts';

const plan={id:'pro',price_cents:1000,price_pln_cents:4500};
const prices=[{plan_id:'pro',billing_interval:'year',amount_cents:10000},{plan_id:'pro',billing_interval:'month',amount_cents:1000}];
test('configured EUR catalogue prices are shown exactly, never relabelled PLN',()=>{
  for(const currency of ['EUR','PLN']){
    assert.deepEqual(publicPlanPrice(plan,prices,'year',currency),{cents:10000,currency:'EUR'});
    assert.deepEqual(publicPlanPrice(plan,prices,'month',currency),{cents:1000,currency:'EUR'});
  }
});
test('unconfigured periods are unavailable, never estimated from monthly prices',()=>{
  assert.equal(publicPlanPrice(plan,prices,'week','EUR').cents,undefined);
  assert.equal(publicPlanPrice(plan,[],'year','PLN').cents,undefined);
  assert.equal(publicPlanPrice(plan,[],'month','PLN').cents,4500);
  assert.deepEqual(publicPlanPrice({...plan,price_pln_cents:null},[],'month','PLN'),{cents:1000,currency:'EUR'});
});
test('free and custom plans retain their meaning for all intervals',()=>{
  for(const interval of ['week','month','year']){
    assert.equal(publicPlanPrice({...plan,price_cents:0},prices,interval,'EUR').cents,0);
    assert.equal(publicPlanPrice({...plan,price_cents:null},prices,interval,'EUR').cents,null);
  }
});
test('landing offers Free plus only the paid plans that have a Stripe price',()=>{
  const plans=[{id:'free',price_cents:0},{...plan},{id:'team',price_cents:3000},{id:'enterprise',price_cents:null}];
  assert.deepEqual(offeredPlans(plans,[]).map((p)=>p.id),['free']);
  assert.deepEqual(offeredPlans(plans,prices).map((p)=>p.id),['free','pro']);
  assert.equal(withMonthlyPrice({...plan,price_cents:999},prices).price_cents,1000);
  assert.equal(withMonthlyPrice({id:'free',price_cents:0},prices).price_cents,0);
});
test('the yearly saving is counted in whole free months, and only from real prices',()=>{
  assert.equal(yearlyFreeMonths(plan,prices),2);
  assert.equal(yearlyFreeMonths(plan,[{plan_id:'pro',billing_interval:'month',amount_cents:1999},{plan_id:'pro',billing_interval:'year',amount_cents:19990}]),2);
  assert.equal(yearlyFreeMonths(plan,[{plan_id:'pro',billing_interval:'month',amount_cents:1000},{plan_id:'pro',billing_interval:'year',amount_cents:13000}]),0);
  assert.equal(yearlyFreeMonths(plan,[prices[1]]),0);
  assert.equal(yearlyFreeMonths({...plan,price_cents:0},prices),0);
});
