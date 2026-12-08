// Engineering SITE VISIT dialogues. They start by themselves when the player walks onto an engineering site.
// {site} is replaced by the site's name. The tags decide which site a dialogue fits ("general" fits every site).
// The first line is always the greeting by the engineer who stands there.
export const SITE_VISITS = `
## Site visit: Safety induction | সাইট ভিজিট: নিরাপত্তা ব্রিফিং | general
Site Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. Thank you. I am here for a site visit.
Site Engineer: Very good. Before we go in, here is a short safety briefing.
You: Sure. What should I know?
Site Engineer: Always wear your helmet, safety boots and reflective vest.
You: I am wearing all of them. What else?
Site Engineer: Walk only on the marked walkways. Don't go under a crane load.
You: Where is the emergency assembly point?
Site Engineer: Near the main gate, by the green sign.
You: Thank you. I feel safe now. Shall we start?
Site Engineer: Yes, please follow me.

## Site visit: First look around | সাইট ভিজিট: প্রথম পরিদর্শন | general
Site Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. It is a big site. How many people work here?
Site Engineer: About two hundred people work here in two shifts.
You: What are the main parts of this site?
Site Engineer: The main plant, the control room, the store and the workshop.
You: Which part is the most important?
Site Engineer: The control room. From there we watch everything.
You: Can I see the control room later?
Site Engineer: Of course. I will take you there at the end.
You: Thank you. Let's begin the tour.

## Site visit: Checking progress | সাইট ভিজিট: কাজের অগ্রগতি দেখা | general
Site Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. I would like to check the progress today.
Site Engineer: Sure. The overall progress is sixty-five percent.
You: Is the work on schedule?
Site Engineer: We are one week behind because of the rain.
You: What is the plan to catch up?
Site Engineer: We have added a night shift and more workers.
You: Please show me the work that was done this week.
Site Engineer: This way, please. We finished these foundations on Tuesday.
You: Good work. Please send me the progress photos every day.

## Site visit: Quality inspection | সাইট ভিজিট: মান পরিদর্শন | general,quality
Site Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. Today I am here for a quality inspection.
Site Engineer: Welcome. What would you like to check first?
You: Let's check the steel bars before the concrete is poured.
Site Engineer: Here they are. The spacing is one hundred fifty millimetres.
You: The cover blocks are missing in this corner.
Site Engineer: You are right. We will fix it before casting.
You: Do you have the test reports for the cement?
Site Engineer: Yes, they are in the site office file.
You: Good. Please don't pour concrete until I sign the checklist.

## Site visit: Materials store | সাইট ভিজিট: মালামালের স্টোর | general,materials
Store Keeper: Assalamualaikum! Welcome to {site}. This is our store.
You: Walaikumassalam. How do you keep the cement dry?
Store Keeper: We keep the bags on wooden pallets, away from the walls.
You: How high can you stack them?
Store Keeper: No more than ten bags high.
You: How do you use the old stock first?
Store Keeper: We follow "first in, first out". Old bags are used first.
You: Where do you keep the steel bars?
Store Keeper: On raised blocks, covered with plastic sheets, so they don't rust.
You: Very well organised. Thank you.

## Site visit: Workers' welfare | সাইট ভিজিট: শ্রমিকদের সুবিধা | general,safety
Site Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. I would like to see the workers' facilities.
Site Engineer: Sure. Here is the rest area with clean drinking water.
You: Do the workers have toilets and a place to wash?
Site Engineer: Yes, there are toilets for men and women, cleaned every day.
You: Is there a first aid box?
Site Engineer: Yes, and two workers are trained in first aid.
You: What are the working hours?
Site Engineer: Eight hours a day, with a one hour lunch break.
You: Good. Healthy workers do better work.

## Site visit: Survey and measurement | সাইট ভিজিট: সার্ভে ও মাপজোখ | general,survey
Surveyor: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. What instrument is that?
Surveyor: This is a total station. It measures angles and distances.
You: What are you measuring now?
Surveyor: I am setting out the centre line of the new building.
You: How accurate is it?
Surveyor: It is accurate to a few millimetres.
You: What is that red and white stick?
Surveyor: It is a prism pole. The total station shoots a laser at it.
You: That's amazing. Thank you for explaining.

## Site visit: End of the visit | সাইট ভিজিট: পরিদর্শনের শেষে | general
Site Engineer: Assalamualaikum! Welcome to {site}. How was your visit today?
You: Walaikumassalam. It was very interesting. I learned a lot.
Site Engineer: Do you have any questions?
You: Yes. What is the biggest challenge here?
Site Engineer: Finishing on time while keeping everyone safe.
You: What advice do you have for a young engineer?
Site Engineer: Visit the site often, ask questions and never stop learning.
You: Thank you for your time and your advice.
Site Engineer: You are welcome. Please sign the visitor book before you leave.
You: Sure. Allah Hafez.

## Site visit: Water treatment plant | সাইট ভিজিট: পানি শোধনাগার | swtp,water,drinking,filtration,pump
Plant Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. Where does the water come from?
Plant Engineer: We take raw water from the river through the intake pumps.
You: The river water looks muddy. How do you clean it?
Plant Engineer: First we add alum. It makes the mud stick together into flocs.
You: Then what happens?
Plant Engineer: The flocs settle in the clarifier. Then the water passes through sand filters.
You: Is it safe to drink after filtering?
Plant Engineer: Not yet. We add chlorine to kill the germs.
You: How much water do you treat every day?
Plant Engineer: About one hundred million litres a day, for the whole city.

## Site visit: Sewage treatment plant | সাইট ভিজিট: পয়ঃশোধনাগার | sewage,stp,sewer
Plant Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. It smells a little here!
Plant Engineer: Yes, that's normal. This is where we clean waste water from the city.
You: What is the first step?
Plant Engineer: Screens remove plastic and big solids. Then grit chambers remove sand.
You: What are those big tanks with bubbles?
Plant Engineer: Aeration tanks. Bacteria eat the dirt, and the air keeps them alive.
You: Where does the clean water go?
Plant Engineer: After settling and disinfection, it goes back into the river.
You: So this plant protects the river from pollution.
Plant Engineer: Exactly. Clean rivers mean healthy people and fish.

## Site visit: Thermal power plant | সাইট ভিজিট: তাপবিদ্যুৎ কেন্দ্র | thermal,thermal-power,boiler,power-generation
Plant Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. How does this plant make electricity?
Plant Engineer: We burn fuel in the boiler to turn water into high-pressure steam.
You: What does the steam do?
Plant Engineer: It spins the turbine, and the turbine turns the generator.
You: What are those big towers?
Plant Engineer: Cooling towers. They cool the water so we can use it again.
You: How much power does this plant make?
Plant Engineer: About six hundred megawatts at full load.
You: Is it bad for the environment?
Plant Engineer: It makes emissions, so we use filters and keep checking the air quality.

## Site visit: Grid substation | সাইট ভিজিট: গ্রিড সাবস্টেশন | grid,substation,power-transmission,transmission,high-voltage,protection
Electrical Engineer: Assalamualaikum! Welcome to {site}. Please stay behind the yellow line.
You: Walaikumassalam. Why can't we go closer?
Electrical Engineer: This equipment carries one hundred thirty-two thousand volts. It is very dangerous.
You: What does a substation do?
Electrical Engineer: It changes the high voltage to a lower voltage for the city.
You: Which machine does that?
Electrical Engineer: The power transformer, the biggest equipment here.
You: What are those tall switches?
Electrical Engineer: Circuit breakers and isolators. They protect the grid when there is a fault.
You: Who controls all this?
Electrical Engineer: The operators in the control room, twenty-four hours a day.

## Site visit: Dam and hydropower | সাইট ভিজিট: বাঁধ ও জলবিদ্যুৎ | dam,hydropower,hydraulic,lake,reservoir
Dam Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. What a huge wall! How high is the dam?
Dam Engineer: It is about forty metres high.
You: What is the lake behind it called?
Dam Engineer: It is called the reservoir. It stores water for the dry season.
You: How do you make electricity from water?
Dam Engineer: Water falls through big pipes called penstocks and spins the turbines.
You: What happens when there is too much water?
Dam Engineer: We open the spillway gates to let the extra water pass safely.
You: How do you know the dam is safe?
Dam Engineer: We have sensors inside the dam that measure movement and water pressure.

## Site visit: Bridge site | সাইট ভিজিট: সেতু নির্মাণ সাইট | bridge,structural,structures,flyover,interchange,expressway,overpass
Bridge Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. How long is this bridge?
Bridge Engineer: It is about six hundred metres long.
You: What is under the river bed?
Bridge Engineer: Deep piles. Some go down more than sixty metres.
You: Why so deep?
Bridge Engineer: The river bed is soft sand, and floods can scour it away.
You: What type of bridge is this?
Bridge Engineer: A prestressed concrete girder bridge, with steel bearings on the piers.
You: What do the expansion joints do?
Bridge Engineer: They let the deck grow and shrink with the heat, without cracking.

## Site visit: Railway station | সাইট ভিজিট: রেলস্টেশন | rail,railway,junction,train
Station Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. How many platforms does this station have?
Station Engineer: Three platforms and five tracks.
You: What is the gauge of the track here?
Station Engineer: We have broad gauge and metre gauge. Some tracks are dual gauge.
You: How do trains change tracks?
Station Engineer: With points, also called switches. They are controlled from the signal cabin.
You: What do the signal colours mean?
Station Engineer: Red means stop, yellow means caution, and green means go.
You: How do you keep the tracks safe?
Station Engineer: Track inspectors walk and check the rails, sleepers and ballast every day.

## Site visit: Airport | সাইট ভিজিট: বিমানবন্দর | airport,aircraft,aerospace,airbase,runway,aerodynamics
Airport Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. How long is the runway?
Airport Engineer: It is about three kilometres long and forty-five metres wide.
You: Why is it so thick?
Airport Engineer: A big plane weighs hundreds of tonnes. The pavement must carry it.
You: What are the lights along the runway?
Airport Engineer: Edge lights and centre line lights. They guide pilots at night.
You: How do pilots know the wind direction?
Airport Engineer: From the windsock and the control tower.
You: Who keeps the runway clean?
Airport Engineer: We sweep it every day. Even a small stone can damage an engine.

## Site visit: Factory and production line | সাইট ভিজিট: কারখানা ও প্রোডাকশন লাইন | factory,vehicle,mechanical,automation,robotics,production,industrial,manufacturing,automotive,mechatronics,machine-design
Production Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. What do you make here?
Production Engineer: We make vehicles and machine parts on an assembly line.
You: What are those orange arms?
Production Engineer: Industrial robots. They weld the car bodies very accurately.
You: Do people still work here?
Production Engineer: Yes. Workers program the robots, check quality and assemble parts.
You: How many vehicles do you make in a day?
Production Engineer: About one hundred twenty, one every four minutes.
You: What happens if a part is faulty?
Production Engineer: The quality team stops it and finds the root cause.

## Site visit: Chemical plant | সাইট ভিজিট: রাসায়নিক কারখানা | chemical,chem,process,refinery,refining
Process Engineer: Assalamualaikum! Welcome to {site}. Please wear these safety goggles.
You: Walaikumassalam. Thank you. What does this plant produce?
Process Engineer: We make fertiliser and some industrial chemicals.
You: What are those tall columns?
Process Engineer: Distillation columns. They separate liquids by their boiling points.
You: Is it dangerous to work here?
Process Engineer: It can be, so we follow strict rules. Every pipe is labelled.
You: What do the colours on the pipes mean?
Process Engineer: They show what is inside: water, steam, gas or chemicals.
You: What if there is a leak?
Process Engineer: Gas detectors raise an alarm and the valves close automatically.

## Site visit: Solar and wind park | সাইট ভিজিট: সৌর ও বায়ু বিদ্যুৎ পার্ক | renew,renewable,solar,wind,battery
Energy Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. There are so many solar panels!
Energy Engineer: Yes, more than forty thousand panels.
You: Why are they tilted?
Energy Engineer: To face the sun better. Here, the best angle is about twenty-four degrees.
You: How much power do the wind turbines make?
Energy Engineer: Each turbine makes about two megawatts when the wind is strong.
You: What happens at night?
Energy Engineer: Big batteries store energy in the day and give it back at night.
You: Do the panels need cleaning?
Energy Engineer: Yes. Dust reduces the power, so we wash them every two weeks.

## Site visit: Nuclear power plant | সাইট ভিজিট: পারমাণবিক বিদ্যুৎ কেন্দ্র | nuclear,radiation,pwr
Nuclear Engineer: Assalamualaikum! Welcome to {site}. Please wear this dosimeter.
You: Walaikumassalam. What does the dosimeter do?
Nuclear Engineer: It measures how much radiation you receive. Today it will be almost zero.
You: How does a nuclear plant make electricity?
Nuclear Engineer: Uranium fuel splits and makes heat. The heat makes steam for the turbine.
You: What is that big dome?
Nuclear Engineer: The containment building. Its thick concrete walls keep everything inside.
You: What happens if something goes wrong?
Nuclear Engineer: The control rods drop in automatically and stop the reaction.
You: That's a lot of safety!
Nuclear Engineer: Yes. In nuclear engineering, safety is the number one rule.

## Site visit: Gas field and offshore platform | সাইট ভিজিট: গ্যাসক্ষেত্র ও অফশোর প্ল্যাটফর্ম | gas,gasfield,offshore,petroleum,drilling
Petroleum Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. How deep are the gas wells?
Petroleum Engineer: About three thousand metres below the ground.
You: How does the gas come up?
Petroleum Engineer: The gas is under high pressure, so it flows up by itself.
You: What is the tall tower?
Petroleum Engineer: That is the drilling rig. It drills new wells.
You: Is the gas ready to use when it comes out?
Petroleum Engineer: No. We remove water and sand in the processing plant first.
You: Where does the gas go after that?
Petroleum Engineer: Through pipelines to power plants, factories and homes.

## Site visit: Mine | সাইট ভিজিট: খনি | mine,mining,mineload,quarry,minerals
Mining Engineer: Assalamualaikum! Welcome to {site}. Stay close to me, please.
You: Walaikumassalam. What do you dig here?
Mining Engineer: We mine coal and hard rock.
You: How do you keep the miners safe underground?
Mining Engineer: Strong roof supports, good ventilation and gas detectors.
You: Why is ventilation so important?
Mining Engineer: Fresh air keeps people healthy and removes dangerous gases.
You: How do you carry the coal out?
Mining Engineer: On long conveyor belts, then by trucks and trains.
You: What happens to the land after mining?
Mining Engineer: We fill it and plant trees. We call it reclamation.

## Site visit: Soil and geotechnical site | সাইট ভিজিট: মাটি ও জিওটেকনিক্যাল সাইট | geotech,geotechnical,soil
Geotechnical Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. What is that machine doing?
Geotechnical Engineer: It is a boring rig. It takes soil samples from deep below.
You: Why do you need soil samples?
Geotechnical Engineer: To know how strong the soil is before we design the foundation.
You: What is the SPT test?
Geotechnical Engineer: We drop a hammer and count the blows to push a sampler thirty centimetres.
You: What does a high number mean?
Geotechnical Engineer: A high number means hard soil. A low number means soft soil.
You: What do you do with soft soil?
Geotechnical Engineer: We use deep piles, or we improve the soil first.

## Site visit: Hospital building services | সাইট ভিজিট: হাসপাতালের বিল্ডিং সার্ভিস | hospital,biomed,biomedical,medical
Biomedical Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. What does a biomedical engineer do in a hospital?
Biomedical Engineer: We install and maintain medical machines, like X-ray and ventilators.
You: What if the power goes off during an operation?
Biomedical Engineer: The UPS works at once, and the generator starts in ten seconds.
You: How does oxygen reach every bed?
Biomedical Engineer: Through copper pipes from the central oxygen plant.
You: Why are the operating rooms so cold?
Biomedical Engineer: Special air handling keeps them cool and clean, with HEPA filters.
You: I never knew so much engineering was inside a hospital!
Biomedical Engineer: Every hospital needs engineers to keep patients safe.

## Site visit: Lifts and escalators in a building | সাইট ভিজিট: বিল্ডিংয়ের লিফট ও এসকেলেটর | mall,lift,escalator
Lift Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. How many lifts are there in this building?
Lift Engineer: Eight passenger lifts, two goods lifts and six escalators.
You: How does a lift go up and down?
Lift Engineer: A motor turns a pulley. Steel ropes lift the car, and a counterweight balances it.
You: What stops the lift from falling?
Lift Engineer: The safety gear. If the lift goes too fast, it grips the rails.
You: How often do you check the lifts?
Lift Engineer: Every month, and a full inspection every year.
You: Can I see the machine room?
Lift Engineer: Yes, it is on the roof. Follow me, and mind the steps.

## Site visit: River ghat and river protection | সাইট ভিজিট: নদী ঘাট ও নদী রক্ষা | river,ghat,jamuna,embankment,marine,shipyard,shipbuilding,naval,port
River Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. The river is so wide here!
River Engineer: Yes. In the monsoon, the Jamuna can be more than ten kilometres wide.
You: Why do the banks fall into the river?
River Engineer: The fast water erodes the sandy banks. We call it river erosion.
You: How do you stop it?
River Engineer: We place geobags and concrete blocks on the slope of the bank.
You: What are those long walls going into the river?
River Engineer: Groynes. They push the fast water away from the bank.
You: Do boats and ships use this ghat?
River Engineer: Yes. We keep the channel deep with dredging so they can pass.

## Site visit: Road and traffic junction | সাইট ভিজিট: রাস্তা ও ট্রাফিক মোড় | traffic,transportation,road,highway,satmatha
Traffic Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. This junction is very busy!
Traffic Engineer: Yes. About five thousand vehicles pass here every hour.
You: How do you control so much traffic?
Traffic Engineer: With traffic signals, lane markings and police at peak time.
You: How do you decide the signal timing?
Traffic Engineer: We count the vehicles on each road and give more green time to the busy ones.
You: What are the layers of a road?
Traffic Engineer: Subgrade, sub-base, base course and the asphalt surface on top.
You: Why do roads get potholes?
Traffic Engineer: Mostly from water and overloaded trucks. Good drainage is very important.

## Site visit: Engineering campus and lab | সাইট ভিজিট: ইঞ্জিনিয়ারিং ক্যাম্পাস ও ল্যাব | campus,education,lab,institute,evlab,science
Professor: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. Which labs do you have here?
Professor: Concrete, soil, electrical, fluid mechanics and computer labs.
You: What is that big machine?
Professor: A universal testing machine. It pulls steel bars until they break.
You: Why do you break them?
Professor: To measure their strength. Then we know if the steel is good enough.
You: Can students use these machines?
Professor: Yes, with a teacher. Learning by doing is the best way.
You: I want to study engineering here one day.
Professor: Study hard, ask questions, and we will see you here!

## Site visit: Waste management complex | সাইট ভিজিট: বর্জ্য ব্যবস্থাপনা কমপ্লেক্স | waste,waste-management,recycling,compost
Environmental Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. How much waste comes here every day?
Environmental Engineer: About three hundred tonnes from the whole city.
You: What happens to it?
Environmental Engineer: First, we separate it: plastic, metal, paper and food waste.
You: What do you do with the food waste?
Environmental Engineer: We make compost, which farmers use as fertiliser.
You: And the plastic?
Environmental Engineer: Clean plastic goes for recycling. The rest goes to the sanitary landfill.
You: How can I help at home?
Environmental Engineer: Separate your waste and use less plastic. That helps a lot!

## Site visit: Electronics and tech park | সাইট ভিজিট: ইলেকট্রনিক্স ও টেক পার্ক | tech,electronics,computer,telecom,computer-science
Electronics Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. What do you build here?
Electronics Engineer: We design circuit boards, software and mobile network equipment.
You: Why does everyone wear blue coats in that room?
Electronics Engineer: It is a clean room. Even small dust can damage the chips.
You: What is a data centre?
Electronics Engineer: A building full of computers called servers. They store our data.
You: Why is it so cold inside?
Electronics Engineer: Servers make heat. Cooling keeps them working.
You: Can I learn to make an app?
Electronics Engineer: Of course! Start with simple coding. Practice every day.

## Site visit: Textile and steel factory | সাইট ভিজিট: টেক্সটাইল ও স্টিল কারখানা | textile,garments,steel,materials,cement,metallurgy,leather,ceramic
Factory Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. What is made in this factory?
Factory Engineer: We turn raw material into finished products, step by step.
You: What is the first step?
Factory Engineer: We check the quality of the raw material when it arrives.
You: Is it hot inside the factory?
Factory Engineer: Yes, in some sections. Workers drink water and take breaks.
You: How do you save energy?
Factory Engineer: We use waste heat recovery and efficient motors.
You: What about the waste water?
Factory Engineer: It goes to our effluent treatment plant before it leaves the factory.

## Site visit: Fire safety training centre | সাইট ভিজিট: ফায়ার সেফটি ট্রেনিং সেন্টার | fire-safety,fire,disaster,building-services
Fire Officer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. What do people learn here?
Fire Officer: How to prevent fires, how to escape, and how to use fire extinguishers.
You: How do I use a fire extinguisher?
Fire Officer: Remember PASS: Pull the pin, Aim at the base, Squeeze, and Sweep.
You: Why at the base of the fire?
Fire Officer: Because the fuel is there. Spraying the flames on top does not help.
You: What does a building need for fire safety?
Fire Officer: Smoke detectors, sprinklers, fire exits and a fire alarm.
You: What should I do if my clothes catch fire?
Fire Officer: Stop, drop and roll! Never run.

## Site visit: Rural engineering | সাইট ভিজিট: গ্রামীণ প্রকৌশল | rural,tubewell,low-cost-housing,rural-electrification,village
Rural Engineer: Assalamualaikum! Welcome to {site}.
You: Walaikumassalam. What kind of engineering is done in villages?
Rural Engineer: We build roads, tubewells, culverts, schools and low-cost houses.
You: How deep is a tubewell?
Rural Engineer: A deep tubewell goes down about two hundred to three hundred metres.
You: Why so deep?
Rural Engineer: The shallow water may have arsenic. Deep water is safer to drink.
You: How do you make houses cheap but strong?
Rural Engineer: We use local bricks, a raised plinth against floods, and a strong roof frame.
You: Do all villages have electricity now?
Rural Engineer: Almost all. Some islands in the river use solar home systems.
`;
