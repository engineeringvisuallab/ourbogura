// Engineering meetings: 20 typical meetings an engineer takes part in. "You" = the player, the engineer.
export const MEETINGS = `
## Meeting: Project kick-off | মিটিং: প্রকল্পের শুরুর মিটিং | meeting
Project Manager: Good morning, everyone. Welcome to the kick-off meeting for the new bridge project.
You: Good morning. Thank you for having me.
Project Manager: Let's introduce ourselves. Please start.
You: I am Ayan, the site engineer. I will look after daily work on site.
Consultant: I am Farhana from the design consultant. I will check the drawings and quality.
Project Manager: The project duration is eighteen months. The budget is fifty crore taka.
You: When can we get the approved drawings?
Consultant: The foundation drawings will be ready next week.
Project Manager: Good. Our first goal is to finish the soil test and the site office.
You: Understood. I will prepare a two-week plan by Thursday.

## Meeting: Daily site coordination | মিটিং: দৈনিক সাইট সমন্বয় | meeting
You: Good morning, team. Let's keep this meeting short, fifteen minutes.
Foreman: Good morning, sir.
You: What did we finish yesterday?
Foreman: We finished the rebar for pile cap number three.
You: Great. What is the plan for today?
Foreman: We will cast the concrete for pile cap three, if the inspector approves.
You: I will call the inspector at nine. Do we have enough cement?
Store keeper: We have two hundred bags. That is enough for today.
You: Any safety issues?
Foreman: One worker had no helmet. We gave him a new one.

## Meeting: Weekly progress review | মিটিং: সাপ্তাহিক অগ্রগতি পর্যালোচনা | meeting
Project Manager: Let's review this week's progress. How much did we complete?
You: We completed forty-two percent of the work. The plan was forty-five percent.
Project Manager: So we are three percent behind. Why?
You: It rained for two days, and the steel delivery was late.
Project Manager: How can we catch up?
You: We can add a second shift for the next two weeks.
Contractor: We can provide ten more workers from Monday.
Project Manager: Good. Please update the schedule and send it to me.
You: I will send the updated schedule by tomorrow.
Project Manager: Thank you. Same time next week.

## Meeting: Design review | মিটিং: ডিজাইন পর্যালোচনা | meeting,design
Design Engineer: Today we will review the design of the water tank.
You: What is the capacity of the tank?
Design Engineer: It is five hundred cubic metres.
You: What is the wall thickness?
Design Engineer: Three hundred millimetres, with double reinforcement.
You: Did you check it for earthquake loads?
Design Engineer: Yes. We used the Bangladesh National Building Code.
You: The drawing does not show the drain pipe. Can you add it?
Design Engineer: Good point. I will add it in the next revision.
You: Thank you. Please mark the changes in a revision cloud.

## Meeting: Toolbox safety talk | মিটিং: টুলবক্স নিরাপত্তা আলোচনা | meeting,safety
You: Good morning, everyone. Today's safety topic is working at height.
Worker: Sir, why is it so important?
You: Falling from height is the biggest cause of deaths on construction sites.
You: Above two metres, you must wear a full body harness.
Worker: Where should we hook the harness?
You: To a strong anchor point or the lifeline, never to a loose pipe.
Worker: What if the scaffold is shaking?
You: Stop work and tell the supervisor immediately.
You: Remember: helmet, harness, boots, and vest. Every day.
Workers: Yes, sir. Safety first!

## Meeting: Quality and concrete test results | মিটিং: মান ও কংক্রিট টেস্টের ফলাফল | meeting,quality,concrete
Quality Engineer: The cube test results for last week's concrete are here.
You: What was the required strength?
Quality Engineer: Twenty-eight megapascals at twenty-eight days.
You: And what did we get?
Quality Engineer: The average is thirty-one. But one cube was only twenty-four.
You: Which pour was that?
Quality Engineer: The slab of the second floor, east side.
You: Let's do a rebound hammer test and take core samples there.
Quality Engineer: I agree. We should also check the water-cement ratio at the plant.
You: Yes. I will talk to the batching plant today.

## Meeting: Budget and cost control | মিটিং: বাজেট ও খরচ নিয়ন্ত্রণ | meeting,cost
Finance Manager: The project has spent sixty percent of the budget.
You: And the physical progress is fifty-five percent.
Finance Manager: So we are spending faster than we are building.
You: The price of steel went up by fifteen percent this year.
Finance Manager: Can we save money anywhere else?
You: We can reuse the steel formwork instead of using new timber.
Contractor: We can also reduce wastage of cement by better storage.
Finance Manager: Please prepare a cost-saving plan.
You: I will prepare it with the contractor by next Monday.
Finance Manager: Thank you. Let's meet again then.

## Meeting: Recovering a delay | মিটিং: দেরি পুষিয়ে নেওয়া | meeting,schedule
Project Manager: The client is worried. We are three weeks behind schedule.
You: The main reason is the late approval of the drawings.
Consultant: We approved them last Friday. They are ready now.
Project Manager: What is your recovery plan?
You: We can work on two areas at the same time, instead of one by one.
Contractor: We need one more crane for that.
Project Manager: How long will it take to bring a crane?
Contractor: About five days.
You: With the crane and night shifts, we can recover two weeks in one month.
Project Manager: Good. Let's present this plan to the client tomorrow.

## Meeting: Meeting with the client | মিটিং: ক্লায়েন্টের সাথে মিটিং | meeting,client
Client: Thank you for coming. I would like an update on my factory building.
You: Of course. The foundation and the ground floor columns are complete.
Client: When will the roof be ready?
You: The steel roof will be finished by the end of next month.
Client: Can we add a mezzanine floor in the warehouse?
You: It is possible, but we need to check the column design first.
Client: Will it increase the cost?
You: Yes, a little. We will send you a cost estimate.
Client: Please send it this week.
You: Certainly. We will send it by Thursday.

## Meeting: Variation and claims | মিটিং: পরিবর্তন ও দাবি | meeting,contract
Contractor: We had to dig deeper because of the soft soil. That was extra work.
You: Yes, I saw it on site. How much extra depth?
Contractor: One and a half metres more than the drawing.
Consultant: Did you take the measurements with our engineer?
Contractor: Yes. The measurement sheet is signed.
You: Then we can process this as a variation order.
Consultant: Please send the rates and quantities in writing.
Contractor: We will send them tomorrow.
You: Remember, please do not start extra work without written approval.
Contractor: Understood. We will follow the contract.

## Meeting: Materials and procurement | মিটিং: মালামাল ও ক্রয় | meeting,materials
Procurement Officer: Let's check the materials we need next month.
You: We need eighty tonnes of steel bars and three thousand bags of cement.
Procurement Officer: Which grade of steel?
You: Grade 500W, from an approved supplier only.
Procurement Officer: The supplier needs two weeks for delivery.
You: Then please order today. We will start the slab in three weeks.
Procurement Officer: Should we ask for test certificates?
You: Yes. Every delivery must have a mill test certificate.
Procurement Officer: I will put it in the purchase order.
You: Thank you. Please share the delivery dates with the store.

## Meeting: Risk assessment | মিটিং: ঝুঁকি মূল্যায়ন | meeting,safety,risk
Safety Officer: Today we will discuss the risks of the deep excavation.
You: The excavation is six metres deep, next to an old building.
Safety Officer: What could go wrong?
You: The soil could collapse, or the old building could crack.
Safety Officer: How do we control it?
You: We will use sheet piles and monitor the building every day.
Safety Officer: What about groundwater?
You: We will run dewatering pumps and check the water level.
Safety Officer: Good. Who is responsible for monitoring?
You: I will be responsible. I will report every morning.

## Meeting: Environmental compliance | মিটিং: পরিবেশগত নিয়ম মেনে চলা | meeting,environment
Environmental Officer: The local people complained about dust from the site.
You: I understand. The trucks make dust on the dirt road.
Environmental Officer: What will you do about it?
You: We will spray water on the road three times a day.
Environmental Officer: And the noise at night?
You: We will stop noisy work after ten p.m.
Environmental Officer: What about the waste water from the site?
You: We will make a settling pond before it goes into the drain.
Environmental Officer: Good. Please keep a daily record.
You: Yes. We will share the record every week.

## Meeting: Testing and commissioning | মিটিং: টেস্টিং ও কমিশনিং | meeting,commissioning
Commissioning Manager: The pump station is ready for testing.
You: Have all the pumps been installed and aligned?
Mechanical Engineer: Yes. All four pumps are aligned and grouted.
You: Is the electrical panel tested?
Electrical Engineer: Yes. Insulation resistance and earthing tests are done.
Commissioning Manager: Then we start with a no-load test tomorrow.
You: What is the plan after that?
Commissioning Manager: A seventy-two hour performance test at full load.
You: I will prepare the test sheets and invite the client.
Commissioning Manager: Great. Let's do it safely and step by step.

## Meeting: A crack is found | মিটিং: ফাটল পাওয়া গেছে | meeting,quality,problem
Foreman: Sir, we found a crack in the beam on the first floor.
You: Show me the photos. How long and how wide is it?
Foreman: It is about one metre long and very thin, like a hair.
Structural Engineer: Is it vertical or diagonal?
Foreman: It is vertical, in the middle of the beam.
Structural Engineer: That looks like a shrinkage crack, not a structural problem.
You: Should we still repair it?
Structural Engineer: Yes. Seal it with epoxy so water cannot get in.
You: I will mark it and monitor it for two weeks.
Structural Engineer: Good. Tell me if it gets wider.

## Meeting: Electrical load planning | মিটিং: বৈদ্যুতিক লোড পরিকল্পনা | meeting,electrical
Electrical Engineer: Let's calculate the electrical load for the new hospital building.
You: What are the main loads?
Electrical Engineer: Lighting, air conditioning, lifts, medical equipment and pumps.
You: What is the total connected load?
Electrical Engineer: About one point two megawatts.
You: Do we need a backup generator?
Electrical Engineer: Yes. A hospital needs a generator and a UPS for the operation theatres.
You: What size of transformer do we need?
Electrical Engineer: Two transformers of one thousand kVA each.
You: Good. One will work and one will be standby.

## Meeting: BIM coordination | মিটিং: বিআইএম সমন্বয় | meeting,design
BIM Coordinator: The 3D model found thirty-five clashes this week.
You: What kind of clashes?
BIM Coordinator: Mostly ducts and pipes running through beams.
Mechanical Engineer: The air duct on level three hits the main beam.
You: Can we move the duct below the beam?
Architect: Then the ceiling will be too low.
Structural Engineer: We can make a small opening in the beam, with extra steel.
You: Please check it and send a sketch.
BIM Coordinator: I will update the model and run the clash test again.
You: Let's solve all the clashes before construction.

## Meeting: Traffic management plan | মিটিং: ট্রাফিক ব্যবস্থাপনা পরিকল্পনা | meeting,traffic,road
Traffic Engineer: The flyover work will close one lane of the main road.
You: For how long?
Traffic Engineer: For about four months.
Police Officer: That road is very busy in the morning.
You: We can do the heavy work at night when traffic is low.
Traffic Engineer: We will put signs five hundred metres before the work zone.
Police Officer: We need flagmen and lights at night.
You: Yes. We will also use cones and barriers.
Traffic Engineer: Let's inform the public by newspaper and radio.
You: Good idea. Safety for road users comes first.

## Meeting: Monsoon and flood preparation | মিটিং: বর্ষা ও বন্যার প্রস্তুতি | meeting,river,weather
Project Manager: The monsoon starts next month. Are we ready?
You: Not fully. The river embankment work is only seventy percent done.
Hydraulic Engineer: The river may rise by four metres in July.
You: We should finish the slope protection with geobags first.
Project Manager: What about the equipment near the river?
You: We will move it to higher ground by the end of the month.
Hydraulic Engineer: Please keep sandbags and pumps ready on site.
You: Yes. We will also set up a flood warning plan with the workers.
Project Manager: Who will watch the water level?
You: A guard will check the gauge every three hours and report to me.

## Meeting: Project close-out and lessons learned | মিটিং: প্রকল্প সমাপ্তি ও শিক্ষা | meeting
Project Manager: The project is complete. Congratulations, everyone!
You: Thank you. It was a great team effort.
Project Manager: Let's talk about lessons learned. What went well?
You: Our safety record was very good. No serious accidents.
Project Manager: What could we do better next time?
You: We should finish the soil investigation before the design starts.
Contractor: Also, materials should be ordered earlier.
Project Manager: Please write these lessons in the final report.
You: I will. I will also hand over all the as-built drawings.
Project Manager: Thank you. Let's celebrate this success!
`;
