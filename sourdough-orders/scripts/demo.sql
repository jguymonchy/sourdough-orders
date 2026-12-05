-- Local demo only. Names and prices are a snapshot of the published V1 menu.
-- Pickup dates, location, hours and capacities are mock values.
INSERT OR IGNORE INTO flavors(id,name,description,price,photo) VALUES
  (101,'Apple Pie','',1300,''),
  (102,'Chili Oil (This is a dip)','Dip',700,''),
  (103,'Cinnamon Raisin','',1300,''),
  (104,'Cinnamon Sugar','',1300,''),
  (105,'Cranberry Orange','',1300,''),
  (106,'Garlic Herb','',1300,'/images/rustic-loaf.jpg'),
  (107,'Honey Oat','',1300,'/images/bakery.jpg'),
  (108,'Jalepeno Popper','',1500,''),
  (109,'Kalamata Olive','',1300,''),
  (110,'Lemon Blueberry','',1300,''),
  (111,'Plain','',1000,'/images/country-loaf.jpg'),
  (112,'Pumpkin Chocolate Chip','',1500,''),
  (113,'Roasted Chili Cheddar','',1300,''),
  (114,'Roasted Red Pepper and Dill','',1300,''),
  (115,'Rosemary','',1300,''),
  (116,'Spinach Feta','',1300,''),
  (117,'Sun Dried Tomato and Parmesan','',1300,''),
  (118,'Tiki Masala','',1300,''),
  (119,'White Chocolate Pecan','',1300,'');

INSERT OR IGNORE INTO markets(date,location,hours,open,published) VALUES
  (date('now','+7 days','weekday 6'),'Festival City Farmers Market, Cedar City · Demo location','9:00 AM – 1:00 PM',1,1),
  (date('now','+14 days','weekday 6'),'Festival City Farmers Market, Cedar City · Demo location','9:00 AM – 1:00 PM',0,1);

INSERT OR IGNORE INTO menu(market,flavor,capacity)
  SELECT markets.date, flavors.id, CASE flavors.name
    WHEN 'Honey Oat' THEN 0 WHEN 'Plain' THEN 24 ELSE 12 END
  FROM markets CROSS JOIN flavors
  WHERE markets.location LIKE '%Demo location' AND flavors.id BETWEEN 101 AND 119;
