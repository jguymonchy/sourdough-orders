-- Use only with the local D1 binding. Re-running keeps existing local reservations.
INSERT OR IGNORE INTO flavors(id,name,description,price,photo) VALUES
  (1,'Country Sourdough','Our signature naturally leavened loaf with a deeply caramelized crust and a soft, open crumb.',1000,'/images/country-loaf.jpg'),
  (2,'Roasted Garlic & Rosemary','Roasted garlic and rosemary folded into a savory loaf made for sharing.',1400,'/images/rustic-loaf.jpg'),
  (3,'Honey Oat','A tender oat loaf with a touch of honey, perfect for breakfast toast.',1200,'/images/bakery.jpg');

INSERT OR IGNORE INTO markets(date,location,hours,open,published) VALUES
  (date('now','+7 days','weekday 6'),'Festival City Farmers Market, Cedar City · Demo location','9:00 AM – 1:00 PM',1,1),
  (date('now','+14 days','weekday 6'),'Festival City Farmers Market, Cedar City · Demo location','9:00 AM – 1:00 PM',0,1);

INSERT OR IGNORE INTO menu(market,flavor,capacity)
  SELECT date,1,24 FROM markets WHERE location LIKE '%Demo location' UNION ALL
  SELECT date,2,12 FROM markets WHERE location LIKE '%Demo location' UNION ALL
  SELECT date,3,0 FROM markets WHERE location LIKE '%Demo location';
