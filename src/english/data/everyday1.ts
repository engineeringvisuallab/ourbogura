// Everyday spoken English, part 1: hospital, shopping mall, lift, fuel, transport, school.
// Format: "## English title | Bangla title | tags" then one line per turn: "Speaker: text". "You" = the player (the child).
export const EVERYDAY_1 = `
## Hospital: At the reception | হাসপাতাল: রিসেপশনে | hospital
Receptionist: Assalamualaikum. Good morning. How can I help you?
You: Good morning. I want to see a doctor, please.
Receptionist: Is this your first visit to our hospital?
You: Yes, it is my first visit.
Receptionist: Please tell me your name and age.
You: My name is Rafi. I am ten years old.
Receptionist: Thank you. Your serial number is twelve. Please wait in the waiting room.
You: Thank you very much.

## Hospital: Talking to the doctor | হাসপাতাল: ডাক্তারের সাথে কথা | hospital
Doctor: Hello. Please sit down. What is the problem?
You: I have a fever and a sore throat.
Doctor: Since when do you have the fever?
You: Since yesterday night.
Doctor: Open your mouth and say "aah", please.
You: Aah.
Doctor: Your throat is red. Take this medicine three times a day, after meals.
You: Thank you, doctor. Should I drink warm water?
Doctor: Yes. Drink warm water and take rest. You will be fine soon.

## Hospital: At the pharmacy | হাসপাতাল: ফার্মেসিতে | hospital,pharmacy
Pharmacist: Hello. Do you have a prescription?
You: Yes, here is my prescription.
Pharmacist: This syrup and these tablets. That will be three hundred taka.
You: How should I take the syrup?
Pharmacist: Two spoons, three times a day, after food.
You: Should I keep it in the fridge?
Pharmacist: No, keep it in a cool, dry place.
You: Okay. Thank you.

## Hospital: At the dentist | হাসপাতাল: দাঁতের ডাক্তারের কাছে | hospital
Dentist: Hi there. Which tooth is hurting?
You: This one, on the left side. It hurts when I eat sweets.
Dentist: Let me check. Please open wide.
You: Is it a big problem?
Dentist: There is a small hole. We call it a cavity. I can fill it today.
You: Will it hurt?
Dentist: No, it will not hurt much. Be brave.
You: Okay. I will brush my teeth twice a day from now on.

## Hospital: Eye test | হাসপাতাল: চোখ পরীক্ষা | hospital
Doctor: Please cover your left eye and read the letters on the chart.
You: E, F, P, T, O, Z.
Doctor: Very good. Now read the small line.
You: Sorry, I cannot see it clearly.
Doctor: Do you get headaches when you read?
You: Yes, sometimes after using the phone.
Doctor: You may need glasses. Also, use the phone less.
You: All right. I will follow your advice.

## Hospital: In the emergency room | হাসপাতাল: জরুরি বিভাগে | hospital,emergency
Nurse: What happened? Are you hurt?
You: My brother fell from his bicycle. His arm is bleeding.
Nurse: Please bring him here. Let me clean the wound.
You: Is it serious?
Nurse: It is a small cut. But the doctor will check for a fracture.
You: Do we need an X-ray?
Nurse: Yes, just to be safe. The X-ray room is on the left.
You: Thank you for helping us so quickly.

## Hospital: Blood test | হাসপাতাল: রক্ত পরীক্ষা | hospital
Lab assistant: Good morning. Are you here for a blood test?
You: Yes. The doctor wrote this test for me.
Lab assistant: Did you eat anything this morning?
You: No, I did not eat anything.
Lab assistant: Good. Please roll up your sleeve. You will feel a small pinch.
You: Okay. I am a little scared.
Lab assistant: Done! You were very brave. The report will be ready at five o'clock.
You: Thank you. I will come back in the evening.

## Hospital: Visiting a patient | হাসপাতাল: রোগী দেখতে যাওয়া | hospital
You: Excuse me, which ward is Mr. Karim in?
Nurse: He is in ward six, bed number fourteen.
You: Can I visit him now?
Nurse: Yes, visiting time is until six. Please keep your voice low.
You: Assalamualaikum, uncle. How are you feeling today?
Uncle: Walaikumassalam. I am feeling better, thank you.
You: I brought some fruits for you. Get well soon.
Uncle: Thank you, my dear. It is so nice to see you.

## Mall: Buying a shirt | মল: শার্ট কেনা | mall,shopping
Shop assistant: Welcome. Are you looking for something?
You: Yes, I want a blue shirt for school.
Shop assistant: What size do you wear?
You: I think medium. Can I try it on?
Shop assistant: Sure. The trial room is over there.
You: It is a little tight. Do you have a large size?
Shop assistant: Yes, here is a large one.
You: This one fits well. How much is it?
Shop assistant: It is eight hundred taka.

## Mall: Asking for a discount | মল: ছাড় চাওয়া | mall,shopping
You: Excuse me, is there any discount on these shoes?
Shop assistant: Yes, there is twenty percent off this week.
You: So what is the price after the discount?
Shop assistant: The price was two thousand. Now it is sixteen hundred taka.
You: Can I pay by card?
Shop assistant: Yes, we accept cards and mobile payment.
You: Great. I will take them.
Shop assistant: Thank you. Here is your bag and your receipt.

## Mall: Returning an item | মল: জিনিস ফেরত দেওয়া | mall,shopping
You: Hello. I bought this watch yesterday, but it is not working.
Shop assistant: I am sorry to hear that. Do you have the receipt?
You: Yes, here it is.
Shop assistant: Would you like a new one or your money back?
You: I would like a new one, please.
Shop assistant: Let me check the new one for you. It is working now.
You: Thank you for your help.
Shop assistant: You are welcome. Have a nice day.

## Mall: At the food court | মল: ফুড কোর্টে | mall,food
Server: Hi! What would you like to order?
You: One chicken burger and a small orange juice, please.
Server: Would you like French fries with that?
You: Yes, please. A small one.
Server: For here or to take away?
You: For here, please.
Server: That will be four hundred fifty taka. Your token number is thirty-two.
You: Thank you. I will wait at that table.

## Mall: Buying a cinema ticket | মল: সিনেমার টিকিট কেনা | mall
You: Two tickets for the four o'clock show, please.
Ticket seller: Which movie would you like to watch?
You: The new cartoon movie.
Ticket seller: Do you want regular seats or premium seats?
You: Regular seats, in the middle if possible.
Ticket seller: Row F, seats ten and eleven. That is six hundred taka.
You: Here you are. Where can we buy popcorn?
Ticket seller: The snack counter is on your right.

## Mall: At the toy shop | মল: খেলনার দোকানে | mall,shopping
You: Excuse me, do you have building blocks?
Shop assistant: Yes, they are on the third shelf.
You: Which one is good for an eight-year-old?
Shop assistant: This city set is very popular. It has three hundred pieces.
You: Does it need batteries?
Shop assistant: No, it does not need batteries.
You: Can you gift wrap it? It is for my cousin's birthday.
Shop assistant: Of course. Please wait two minutes.

## Mall: Buying a mobile phone | মল: মোবাইল ফোন কেনা | mall,shopping,phone
You: I want to buy a phone for my father.
Salesman: What is your budget?
You: Around fifteen thousand taka.
Salesman: This model has a good camera and a big battery.
You: How long is the warranty?
Salesman: One year warranty for the phone and six months for the battery.
You: Does it come with a charger?
Salesman: Yes, a fast charger and a cover are in the box.

## Mall: At the supermarket | মল: সুপারমার্কেটে | mall,shopping,food
You: Excuse me, where can I find rice and lentils?
Staff: Aisle number four, next to the oil.
You: And where is the milk?
Staff: Milk and eggs are in the fridge section at the back.
You: Do you have small trolleys?
Staff: Yes, there are baskets near the entrance.
You: Thank you. Is the bakery open now?
Staff: Yes, fresh bread just came in.

## Mall: Paying at the cash counter | মল: ক্যাশ কাউন্টারে বিল দেওয়া | mall,shopping
Cashier: Hello. Please put your items here.
You: Here they are.
Cashier: Do you need a bag?
You: No, thank you. I brought my own bag.
Cashier: Very good. The total is one thousand two hundred taka.
You: Here is fifteen hundred.
Cashier: Here is your change, three hundred taka, and your receipt.
You: Thank you. Have a good day.

## Mall: Lost in the mall | মল: মলে হারিয়ে যাওয়া | mall,emergency
You: Excuse me, sir. I cannot find my mother.
Security guard: Don't worry. Where did you see her last?
You: Near the shoe shop on the second floor.
Security guard: What is your mother's name and what is she wearing?
You: Her name is Nasrin. She is wearing a green dress.
Security guard: I will make an announcement. Please stay with me.
You: Thank you. I am a bit scared.
Security guard: Look, she is coming. You are safe now.

## Lift: Inside the lift | লিফট: লিফটের ভিতরে | lift,mall,building
You: Excuse me, could you hold the door, please?
Man: Sure. Which floor?
You: Fifth floor, please.
Man: Here you go. I am going to the eighth floor.
You: Thank you. Is this lift going up?
Man: Yes, it is going up.
You: This is my floor. Excuse me, may I get out?
Man: Of course. Have a nice day.

## Lift: The lift is stuck | লিফট: লিফট আটকে গেছে | lift,emergency,building
You: Oh no! The lift has stopped between the floors.
Lady: Stay calm. Don't try to open the door.
You: What should we do now?
Lady: Press the alarm button and use the intercom.
Guard (intercom): Hello, this is security. Is everyone okay?
You: Yes. We are stuck between the third and fourth floors.
Guard (intercom): The technician is coming. Please wait five minutes.
You: Okay. Thank you. We will wait calmly.

## Lift: A crowded lift | লিফট: ভিড়ের লিফট | lift,building
You: Is there space for one more person?
Lady: Sorry, the lift is full. The limit is eight people.
You: No problem. I will wait for the next one.
Guard: The other lift is coming now.
You: Thank you. Can I use the stairs to go to the second floor?
Guard: Yes, the stairs are on your left.
You: Great. It is only two floors.
Guard: Good idea. Walking is healthy too!

## Lift: Lift safety rules | লিফট: লিফটের নিরাপত্তা নিয়ম | lift,building,safety
Child: Can I jump in the lift? It is fun.
You: No, please don't jump. It is not safe.
Child: Why can't I press all the buttons?
You: Because other people need the lift too. Press only your floor.
Child: What do we do if there is a fire?
You: Never use the lift in a fire. Always use the stairs.
Child: I will remember that.
You: Good. Safety first!

## Lift: On the escalator | লিফট: এসকেলেটরে | lift,mall
Mother: Hold my hand. We are going on the escalator.
You: Which way is going up?
Mother: This one on the right is going up.
You: Should I stand on the yellow line?
Mother: No. Stand inside the yellow lines and hold the handrail.
You: Can I sit on the steps?
Mother: No, never sit. Keep your shoes and clothes away from the edges.
You: Okay. We are at the top. Step off carefully!

## Fuel station: Filling petrol | ফুয়েল স্টেশন: পেট্রোল নেওয়া | fuel
Attendant: Assalamualaikum. Petrol or octane?
You: Octane, please.
Attendant: How much do you want?
You: Please fill it up. Full tank.
Attendant: Please turn off the engine.
You: Okay. Engine is off. How much is it?
Attendant: Thirty-five litres. That is four thousand two hundred taka.
You: Here is the money. Can I get a receipt, please?

## Fuel station: Buying CNG | ফুয়েল স্টেশন: সিএনজি নেওয়া | fuel
Attendant: Please get out of the car. We are filling gas.
You: Why do we have to get out?
Attendant: It is a safety rule. Gas is under high pressure.
You: I understand. How long will it take?
Attendant: About five minutes. There is a queue.
You: Can I wait in the shade over there?
Attendant: Yes, but please don't smoke or use fire.
You: Of course. Thank you.

## Fuel station: Charging an electric car | ফুয়েল স্টেশন: ইলেকট্রিক গাড়ি চার্জ | fuel,ev
You: Hello. Can I charge my electric car here?
Staff: Yes. Charger number two is free.
You: Is it a fast charger?
Staff: Yes. It can charge from twenty to eighty percent in thirty minutes.
You: How do I pay?
Staff: Scan the QR code or pay at the counter.
You: Is there a place to sit while I wait?
Staff: Yes, we have a small cafe with free Wi-Fi.

## Fuel station: Checking tyre air | ফুয়েল স্টেশন: চাকার বাতাস দেখা | fuel,car
You: Excuse me, can you check the air in my tyres?
Attendant: Sure. What pressure do you need?
You: Thirty-two PSI, I think.
Attendant: The front left tyre is low. Only twenty-four.
You: Is there a puncture?
Attendant: I don't see a nail. I will fill it now.
You: Thank you. How much do I owe you?
Attendant: It is free for our customers.

## Fuel station: At the car wash | ফুয়েল স্টেশন: গাড়ি ধোয়া | fuel,car
You: Hello. How much is a car wash?
Worker: Outside wash is three hundred. Inside and outside is six hundred.
You: Inside and outside, please.
Worker: Please take your valuables out of the car.
You: Okay. How long will it take?
Worker: About forty minutes.
You: Can you also clean the floor mats?
Worker: Yes, that is included.

## Transport: Buying a bus ticket | যাতায়াত: বাসের টিকিট কেনা | bus,transport
You: One ticket to Dhaka, please.
Counter man: For which time?
You: The ten o'clock bus. Is it AC?
Counter man: Yes, it is an AC bus. The fare is eight hundred taka.
You: Can I have a window seat?
Counter man: Seat A3 is a window seat. Is that okay?
You: Yes, perfect. Where does the bus leave from?
Counter man: From gate number two. Please come fifteen minutes early.

## Transport: Riding a rickshaw | যাতায়াত: রিকশায় চড়া | rickshaw,transport
You: Uncle, will you go to Satmatha?
Rickshaw puller: Yes, I will. Get in.
You: How much will it cost?
Rickshaw puller: Fifty taka.
You: Fifty is too much. Is forty okay?
Rickshaw puller: Okay, forty taka. Hold on tight.
You: Please stop here, near the bank.
Rickshaw puller: Here we are. Forty taka, please.

## Transport: At the train station | যাতায়াত: রেলস্টেশনে টিকিট | train,transport,station
You: Good morning. When is the next train to Rajshahi?
Clerk: The next train leaves at two thirty.
You: Two tickets, please. One adult and one child.
Clerk: Do you want a seat in AC chair or shovan class?
You: AC chair, please.
Clerk: Here are your tickets. Coach number five, seats twenty and twenty-one.
You: Which platform?
Clerk: Platform number one. Please check the board for any changes.

## Transport: On the train | যাতায়াত: ট্রেনের ভিতরে | train,transport
You: Excuse me, I think this is my seat. Number twenty.
Passenger: Oh, sorry. Let me check my ticket. Yes, mine is twenty-two.
You: No problem. Can I put my bag on the rack?
Passenger: Sure, there is space.
You: Do you know when we reach Santahar?
Passenger: In about forty minutes.
TTE: Tickets, please.
You: Here are our tickets, sir.

## Transport: Airport check-in | যাতায়াত: বিমানবন্দরে চেক-ইন | airport,transport
Officer: Good morning. May I see your passport and ticket?
You: Here you are.
Officer: How many bags are you checking in?
You: Just one bag. This small one is my hand luggage.
Officer: Please put the bag on the scale. Did you pack it yourself?
You: Yes, I did.
Officer: Here is your boarding pass. Gate seven, boarding at nine fifteen.
You: Thank you. Where is the security check?

## Transport: Airport security | যাতায়াত: বিমানবন্দরে নিরাপত্তা পরীক্ষা | airport,transport,safety
Security officer: Please put your bag and phone in the tray.
You: Do I need to take off my belt?
Security officer: Yes, please, and your watch too.
You: I have a water bottle in my bag.
Security officer: Sorry, liquids are not allowed. Please drink it or throw it away.
You: Okay, I will throw it away.
Security officer: Please walk through the gate. All clear.
You: Thank you, officer.

## Transport: At the boarding gate | যাতায়াত: বোর্ডিং গেটে | airport,transport
Announcer: Passengers for flight BG 402, please come to gate seven.
You: Excuse me, is this the line for flight four-oh-two?
Staff: Yes. May I see your boarding pass?
You: Here it is. Seat 14A.
Staff: Thank you. Have a nice flight.
Cabin crew: Welcome on board. Your seat is on the left, by the window.
You: Thank you. Where can I put my bag?
Cabin crew: In the overhead bin, please. Fasten your seat belt.

## Transport: Booking a ride on an app | যাতায়াত: অ্যাপে রাইড নেওয়া | taxi,transport,phone
Driver (phone): Hello, I am your driver. Where are you exactly?
You: I am in front of the City Mall, near the main gate.
Driver (phone): I will be there in three minutes. White car.
You: Okay. What is the car number?
Driver (phone): It ends with four-five-six-seven.
Driver: Hello. Are you going to the railway station?
You: Yes, that is right. How long will it take?
Driver: About fifteen minutes if there is no traffic jam.

## Transport: Asking for directions | যাতায়াত: পথ জিজ্ঞেস করা | directions,transport
You: Excuse me, sir. How can I get to the post office?
Man: Go straight and take the second right.
You: Is it far from here?
Man: No, it is about five minutes on foot.
You: Is it next to the bank?
Man: Yes, it is opposite the bank, beside a big mosque.
You: Thank you so much.
Man: You are welcome. Be careful crossing the road.

## Transport: I am lost | যাতায়াত: পথ হারিয়ে গেছি | directions,transport
You: Excuse me, can you help me? I think I am lost.
Woman: Of course. Where do you want to go?
You: To Edward Park.
Woman: You are going the wrong way. It is behind you.
You: Oh! Should I take a rickshaw?
Woman: Yes, it is about two kilometres. A rickshaw is best.
You: How much should I pay?
Woman: About thirty or forty taka.

## Transport: At the bus stop | যাতায়াত: বাস স্ট্যান্ডে | bus,transport
You: Excuse me, which bus goes to the university?
Man: Bus number seven goes there.
You: How often does it come?
Man: Every fifteen minutes.
You: How many stops is it from here?
Man: About six stops. Ask the conductor to tell you.
You: Thank you. Here it comes!
Man: Have a good day.

## Transport: CNG auto-rickshaw | যাতায়াত: সিএনজি অটোরিকশা | transport
You: Will you go to the bus terminal?
Driver: Yes. Two hundred taka.
You: Is it with the meter?
Driver: No meter. Fixed price.
You: One hundred fifty is fair. It is not that far.
Driver: Okay, one hundred seventy. Final price.
You: All right. Please drive slowly and safely.
Driver: Don't worry. I am a careful driver.

## School: First day at a new school | স্কুল: নতুন স্কুলে প্রথম দিন | school
Teacher: Good morning, class. We have a new student today.
You: Good morning, everyone. My name is Ayan.
Teacher: Where are you from, Ayan?
You: I am from Bogura. We just moved here.
Teacher: Welcome to our school. What is your favourite subject?
You: I like science and mathematics.
Teacher: Wonderful. Please sit next to Tanvir.
Tanvir: Hi Ayan! Nice to meet you.

## School: Asking the teacher a question | স্কুল: শিক্ষককে প্রশ্ন করা | school
You: Excuse me, sir. May I ask a question?
Teacher: Of course. Go ahead.
You: I don't understand how plants make food.
Teacher: Plants use sunlight, water and air. This is called photosynthesis.
You: Can you say that word again, please?
Teacher: Pho-to-syn-the-sis.
You: Thank you, sir. Now I understand.
Teacher: Good question. Always ask when you are not sure.

## School: Borrowing a pencil | স্কুল: পেন্সিল ধার চাওয়া | school,friends
You: Excuse me, can I borrow your pencil?
Friend: Sure, here you are.
You: Thank you. Do you also have an eraser?
Friend: Yes, but please give it back after class.
You: Of course. I forgot my pencil box at home.
Friend: It happens. You can share mine today.
You: Thanks a lot. You are a good friend.
Friend: No problem!

## School: Homework is late | স্কুল: হোমওয়ার্ক জমা দিতে দেরি | school
Teacher: Where is your homework?
You: I am sorry, Miss. I could not finish it.
Teacher: Why not?
You: I was sick yesterday. I had a fever.
Teacher: I see. Are you feeling better now?
You: Yes, I am better. Can I submit it tomorrow?
Teacher: Yes, you can. Please bring it tomorrow morning.
You: Thank you, Miss. I will.

## School: In the school library | স্কুল: স্কুল লাইব্রেরিতে | school,library
You: Excuse me, I would like to borrow this book.
Librarian: Do you have your library card?
You: Yes, here it is.
Librarian: You can keep the book for two weeks.
You: Can I take two books?
Librarian: Yes, students can take two books at a time.
You: When should I return them?
Librarian: On the twentieth of this month. Please keep them clean.

## School: In the canteen | স্কুল: ক্যান্টিনে | school,food
You: Can I have a samosa and a cup of tea, please?
Canteen man: Sorry, tea is only for teachers. Would you like juice?
You: Okay, a mango juice, please.
Canteen man: That is forty taka.
You: Here is fifty taka.
Canteen man: Here is your change, ten taka.
You: Is the samosa hot?
Canteen man: Yes, it just came out of the pan. Be careful.

## School: Sports day | স্কুল: খেলার দিন | school,sports
Teacher: Who wants to join the running race?
You: I do, sir! Which race can I join?
Teacher: The one hundred metres race for class five.
You: When does it start?
Teacher: At ten o'clock. Please warm up first.
You: I am ready. On your marks, get set, go!
Friend: Well done! You came second!
You: Thank you! Next year I will try to win.

## School: Asking for leave | স্কুল: ছুটি চাওয়া | school
You: Good morning, sir. May I talk to you for a minute?
Teacher: Yes, of course.
You: I need leave tomorrow. My cousin's wedding is in Rajshahi.
Teacher: Did you bring a letter from your parents?
You: Yes, here is the application.
Teacher: All right. Please ask a friend for the class notes.
You: I will. Thank you, sir.
Teacher: Enjoy the wedding.

## School: Group project | স্কুল: গ্রুপ প্রজেক্ট | school,friends
Friend: Our project is about saving water. What should we do first?
You: Let's divide the work. I can draw the poster.
Friend: Good idea. I will write the facts.
Another friend: I can make a small model of a rainwater tank.
You: When should we meet?
Friend: How about Saturday afternoon at my house?
You: That works for me. Let's bring colour pens.
Friend: Great teamwork!

## School: Feeling nervous before an exam | স্কুল: পরীক্ষার আগে ভয় | school
You: I am so nervous about the maths exam.
Friend: Did you practise the questions?
You: Yes, but I still feel worried.
Friend: Take a deep breath. You know more than you think.
You: What if I forget the formula?
Friend: Read each question slowly. Start with the easy ones.
You: Thank you. That really helps.
Friend: Good luck! You will do great.
`;
