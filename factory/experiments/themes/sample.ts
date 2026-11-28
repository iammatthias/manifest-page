/**
 * The sample entry at three lengths. Blocks are [kind, content]; ['img', n] is shown when the
 * image count is above n, so one entry serves "no image", "one image" and "several".
 * Every word is sample text written for this study.
 */
export type Block = ['p' | 'h2' | 'quote', string] | ['ul', string[]] | ['img', number];

const short: Block[] = [
  ['img', 0],
  ['p', 'The last evening boat left at 15:40 with nine of us on board. From Monday there are two crossings a day, and the late one does not come back until March.'],
  ['img', 1],
  ['img', 2],
];

const medium: Block[] = [
  ['img', 0],
  ['p', 'The timetable on the pier still lists six crossings a day. From Monday there are two, and the [winter schedule](#mix) drops the late boat until March.'],
  ['p', 'We rode the last evening crossing with a flask and the dog. Nine other people were on board, and most of them knew each other. The crew had already taken the summer awning down, so everyone stood on the open deck in coats and watched the town get smaller.'],
  ['quote', 'You can tell the season is over when the crew starts waving at you.'],
  ['img', 1],
  ['p', 'The crossing takes twenty-two minutes. In July it is full of bicycles and children and nobody looks at the water. In November you can hear the engine change note when the boat turns into the channel, and the gulls follow it the whole way because there is nothing else moving in the bay.'],
  ['h2', 'What changes'],
  ['ul', ['Two crossings a day, at 8:10 and 15:40', 'No cars on Sundays', 'The café on the pier closes at noon']],
  ['img', 2],
  ['p', 'The island shop keeps its own hours through the winter and posts them on the door each week. If you are coming over for the day, bring lunch, and check the wind before you leave: the afternoon boat does not sail in anything over force seven.'],
];

const long: Block[] = [
  ['img', 0],
  ['p', 'The timetable on the pier still lists six crossings a day. From Monday there are two, and the [winter schedule](#mix) drops the late boat until March. We went down on Saturday to ride the last evening crossing of the year, because we have done it every year since we moved here, and because the dog likes the ferry more than she likes anything on either shore.'],
  ['p', 'There were nine other people on board. Most of them knew each other. The crew had taken the summer awning down during the week, so everyone stood on the open deck in coats and watched the town get smaller. Nobody took a photograph. In July the same deck is full of bicycles and children and people holding their phones over the rail, and nobody looks at the water at all.'],
  ['quote', 'You can tell the season is over when the crew starts waving at you.'],
  ['h2', 'The crossing'],
  ['p', 'It takes twenty-two minutes from pier to pier. The boat backs out past the lifeboat station, turns in the pool below the breakwater, and then runs straight down the channel between the two rows of marker posts. You can hear the engine change note at the turn. After that it settles to a steady knock that comes up through the deck plates and into your feet, and the gulls fall in behind the stern because there is nothing else moving in the bay.'],
  ['p', 'Halfway over, the channel bends around the sandbank that everyone calls the Table. At low water it stands a metre clear and the seals lie on it in a row. At high water there is only a line of paler green to show where it is, and the skipper leaves the wheelhouse door open so that he can lean out and look for it. He has done the crossing for thirty-one years and he still looks.'],
  ['p', 'The island pier is shorter than the town one and has no shelter. A single lamp stands at the end of it. When the boat comes alongside, the deckhand steps across with the line before the gap has closed, which the notice on the rail says passengers must never do.'],
  ['img', 1],
  ['h2', 'Who was on board'],
  ['p', 'The woman who runs the island shop was coming back from the wholesaler with eleven boxes on a hand truck. Two men from the boatyard had a new propeller shaft wrapped in a blanket. A girl of about fifteen sat on the life-jacket locker doing homework with a torch held in her teeth, and looked up only when the dog put her nose in the school bag.'],
  ['p', 'The rest were people like us, with no reason to be there except that it was the last one. A retired couple had brought folding stools. A man in a yellow jacket stood at the bow the whole way with his back to everybody, and got off at the island, and was still standing on the pier when the boat left again. We never found out who he was. The deckhand said he comes every year and has never bought a return ticket.'],
  ['p', 'We shared the flask with the couple on the stools. They told us they had met on this boat in 1979, when it was a different boat with the same name, and that the old one had a coal stove in the saloon that the crew let passengers cook on. They did not seem to think this was remarkable.'],
  ['h2', 'What changes on Monday'],
  ['p', 'The winter timetable is the one thing on the pier that is printed new each year. The harbour office pins it up over the summer one, and by spring the corners of both are showing.'],
  ['ul', ['Two crossings a day, at 8:10 and 15:40 from the town, returning twenty-five minutes later', 'No cars on Sundays, and no cars at all when the ramp is iced', 'The café on the pier closes at noon and does not open on Mondays', 'Freight goes on the morning boat only, booked the day before', 'The ticket hut is shut; you pay the deckhand in cash']],
  ['p', 'The afternoon boat does not sail in anything over force seven. The harbour office puts a red board at the top of the pier steps when it is cancelled, and people who live on the island learn to look for it from the road before they walk down. If the morning boat goes and the afternoon one does not, you stay where you are. The shop keeps a list of spare beds.'],
  ['h2', 'The café'],
  ['p', 'For most of the year the café on the town pier is the only warm room within ten minutes of the water. It has six tables, a counter with a glass case, and a window that faces straight down the channel, so you can watch the boat come all the way in and still be at the gangway before the line is made fast.'],
  ['p', 'In winter it opens at seven for the morning boat and closes at noon. The owner bakes at home and carries everything down in two crates. There is soup on Fridays. She told us she keeps it open through the dark months for about thirty regulars and loses a little money each week doing it, and that she has stopped adding it up.'],
  ['p', 'The noticeboard by the door is where the island finds out what is happening in town and the other way round. This week it had a lost glove, a piano for sale, the date of the lifeboat supper, and a card in careful capitals asking whoever borrowed the long ladder from the chapel to bring it back before Advent.'],
  ['img', 2],
  ['h2', 'The other shore'],
  ['p', 'About ninety people live on the island all year. There is the shop, the chapel, a school with one room and fourteen pupils, and a boatyard that employs six. Everything else comes over on the ferry: the post, the bread, the doctor on Tuesdays, the vet when someone has rung for him.'],
  ['p', 'When there are six boats a day, the island is a suburb with a view. People work in town and come home for supper. When there are two, it turns back into a place of its own. The school day is fitted around the morning boat. The shop orders for a week at a time. People who have not spoken since Easter end up sharing a car to the pier, and by February everyone knows what everyone else is reading.'],
  ['p', 'Some of them say they like the winter better. The woman from the shop said that the summer is when she earns her living and the winter is when she has her life, and then she laughed and said not to write that down. The girl with the homework said nothing happens for five months and she cannot wait to leave. They are probably both right.'],
  ['h2', 'The boat'],
  ['p', 'She was built in 1986 on the east coast and came round by sea, which took nine days and is still talked about. She is twenty-four metres long, carries ninety-six passengers and four cars, and draws so little water that she can use the island pier at any state of the tide. The hull has been replated twice. The engine is the original one.'],
  ['p', 'Everything on board has been mended by somebody who is still alive to tell you about it. The saloon benches were re-covered by the skipper’s sister. The brass bell came from the previous boat and is rung once on leaving each pier, by hand, with a rope that the deckhand splices new each spring. A framed chart of the bay hangs by the stairs with the Table drawn in the wrong place, and nobody will let it be corrected.'],
  ['p', 'The council has talked for ten years about a replacement. There is a drawing of it in the harbour office: taller, with a lift and a closed car deck and room for a hundred and fifty. It would need a longer pier on the island and a deeper channel, and so far the money has been found for neither. The crew say the drawing gets a little more faded each time they are shown it.'],
  ['h2', 'Weather'],
  ['p', 'The bay is shallow and faces south-west, so the wind that matters is the one that comes straight in. A force six raises a short steep sea in the channel within the hour. The boat can manage that and the passengers mostly cannot, and the skipper has a rule that he will not sail if he would not take his own mother.'],
  ['p', 'Fog is worse than wind. The marker posts are forty metres apart and in thick fog you cannot see from one to the next. The boat has radar now, but the skipper learned the channel before it did, by counting seconds between posts at a fixed speed, and on the worst mornings he still counts under his breath with the radar switched on beside him.'],
  ['p', 'Last January the boat did not sail for six days. The island ran short of bread on the third and of patience on the fifth. On the seventh morning the wind dropped at dawn, and people who were there say that half the island was standing on the pier in the dark when the boat came round the breakwater with her lights on, and that somebody started clapping.'],
  ['p', 'Ice is rare. The ramp freezes a few mornings each winter, and then cars stay ashore and the deckhand throws grit from a bucket. Once, in 2010, the pool below the breakwater froze over, and the boat broke her own way out with the children from the island school standing at the bow to watch.'],
  ['p', 'None of this is on the timetable. The printed sheet gives two times and a telephone number. The rest you are expected to learn by living here, or by asking in the café, where somebody will always know whether she is sailing before the harbour office does.'],
  ['h2', 'Coming back'],
  ['p', 'The boat waits fifteen minutes at the island and then goes back empty, or nearly. We were the only passengers on the return. The deckhand coiled the lines and went into the wheelhouse, and we had the whole deck and the last of the light.'],
  ['p', 'It gets dark quickly on the water at this time of year. By the Table the town was a row of lamps and the sky behind it had gone the colour of slate. The dog lay down against the engine casing where it was warm. Somewhere astern the island lamp came on, and we watched it until the breakwater got in the way.'],
  ['p', 'At the town pier the skipper cut the engine early and let the boat drift the last few metres, the way he does when there is no wind and nobody waiting. Then he leaned out of the wheelhouse door and said goodnight to us by name, which he had never done before, and went back in to write up the log.'],
  ['h2', 'If you want to go'],
  ['p', 'The morning boat is the better one. You get a full day on the island and the light is behind you on the way out. Bring lunch, because the shop shuts between one and three, and bring cash for the fare.'],
  ['p', 'Walk north from the pier along the shore path. It is forty minutes to the old signal station, and there is a bench there out of the wind. Be back at the pier by half past three. The boat does not wait, and the list of spare beds is shorter than it used to be.'],
  ['p', 'The full timetable returns on the last Saturday in March. We will be on the first evening boat, with the flask and the dog.'],
];

export const SAMPLE = { short, medium, long };
