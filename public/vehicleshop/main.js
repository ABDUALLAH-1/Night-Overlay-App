if (typeof $ !== "undefined") {
    var firstCategory = false
    var firstVehicle = false
    var isAvailable = false
    var currentVehicleModel = ""
    var currentVehiclePrice = 0

    function loadVehicleData(model, price, available) {
        currentVehicleModel = model
        currentVehiclePrice = price
        isAvailable = available

        var label = model.charAt(0).toUpperCase() + model.slice(1)
        // Find custom label if in data
        if (window.VEHICLESHOP_DATA && window.VEHICLESHOP_DATA.vehicles) {
            for (var cat in window.VEHICLESHOP_DATA.vehicles) {
                var found = window.VEHICLESHOP_DATA.vehicles[cat].find(function(v) { return v.model === model; })
                if (found) {
                    label = found.label
                    break
                }
            }
        }

        $('.vehicleName').text(label)
        $('.vehiclePriceText').text(formatBalance(price))
        $('.total').text(formatBalance(price))

        // Calculate performance metrics matching original formula
        var p = Number(price) || 20000
        var speedRating = Math.min(10, Math.max(3, Math.floor(p / 50000) + 5))
        var brakeRating = Math.min(10, Math.max(4, speedRating - 1))
        var torqueVal = Math.min(500, Math.floor(p / 300) + 150)
        var powerVal = Math.min(500, Math.floor(p / 250) + 180)
        var accelVal = Math.min(0.9, (speedRating / 12))
        var seats = (cat === 'plane' || cat === 'helicopter') ? 4 : (cat === 'bike' ? 1 : (speedRating > 8 ? 2 : 4))

        loadMaxSpeed(speedRating)
        loadBreaking(brakeRating >= 10 ? "1" : ("0.0" + brakeRating))
        loadTorque(torqueVal)
        loadPower(powerVal)
        loadAcceleration(accelVal)
        loadSeat(seats)
    }

    $(function() {
        window.addEventListener('message', function(event) {
            var data = event.data   
            if(!data) return

            if(data.type == "addCategory" ) {
                let div = `<div onclick="selectCategory('`+data.name+`')" class="category category_`+data.name+`">
                <p class="categoryTitle">`+data.title+`</p>
                <img class="categoryImage" src="images/categories/`+data.image+`">
                </div>`
                $('#categoryArea').append(div)
                if(!firstCategory) {
                    selectCategory(data.name)
                    firstCategory = true
                }
            }
            if(data.type == "addVehicle" ) {
                let div = `<div onclick="selectVehicle('`+data.model+`', '`+data.price+`', `+data.available+`)" class="vehicle vehicle_`+data.model+`">
                <img src="images/vehicleBox.png" class="vehicleBox">
                <img src="images/vehicles/`+data.model+`.webp" class="vehicleImage">
                <p class="vehicleText">`+data.label+`</p>
                <p class="vehiclePrice">`+formatBalance(data.price)+`</p>
                </div>`
                $('#vehicleArea').append(div)
                if(!firstVehicle) {
                    selectVehicle(data.model, data.price, data.available)
                    firstVehicle = true
                }
            }
            if(data.type == "loadVehicle" ) {
                $('.vehicleName').text(data.label)
                $('.vehiclePriceText').text(formatBalance(data.price))
                $('.total').text(formatBalance(data.price))
    
                loadMaxSpeed(data.maxSpeed)
                loadBreaking(data.breaking)
                loadTorque(data.torque)
                loadPower(data.power)
                loadAcceleration(data.acceleration)
                loadSeat(data.seat)
            }
            if(data.type == "open" ) {
                $('body').show()
            }
            if(data.type == "exit" ) {
                exit()
            }
            if(data.type == "hide" ) {
                $('body').hide()
            }
            if(data.type == "addColor" ) {
                let div = `<div onclick="changeColor(`+data.id+`)" class="colorPalete color_`+data.id+`"></div>`
                $('#colorArea').append(div)
                $('.color_'+data.id).css('background', "radial-gradient(50% 50% at 50% 50%, rgb("+data.color+") 0%, rgba("+data.color+", 0.62) 100%)")
            }
        })

        // Auto initialize from data.js in standalone mode
        if (window.VEHICLESHOP_DATA) {
            $('body').show()

            // Load colors
            if (window.VEHICLESHOP_DATA.colors) {
                window.VEHICLESHOP_DATA.colors.forEach(function(c) {
                    window.postMessage({
                        type: "addColor",
                        id: c.id,
                        color: c.r + ", " + c.g + ", " + c.b
                    }, "*")
                })
            }

            // Load categories
            if (window.VEHICLESHOP_DATA.categories) {
                window.VEHICLESHOP_DATA.categories.forEach(function(cat) {
                    window.postMessage({
                        type: "addCategory",
                        name: cat.id,
                        title: cat.title,
                        image: cat.image
                    }, "*")
                })
            }
        }
    })
    
    function changeColor(id) {
        if (window.parent) {
            window.parent.postMessage({ action: 'changeColor', id: id }, '*')
        }
    }
    
    function loadMaxSpeed(speed) {
        let format = speed.toString()[0]
    
        $('.speedValue').text(format+"/"+"10")
        $('.speedStick').removeClass('activeValue')
    
        var i, toplam = 0;
    
        for(i = 1; i < parseInt(format)+1; i++) {
            $('.speedStick'+i).addClass('activeValue')
        }
    }
    
    function loadBreaking(data) {
        var format;
        if(data.toString()[0] == "1") {
            format = 10
        }
        else {
            format = data.toString()[3] || "5"
        }
    
        $('.brakeValue').text(format+"/"+"10")
        $('.brakeStick').removeClass('activeValue')
    
        var i, toplam = 0;
    
        for(i = 1; i < parseInt(format)+1; i++) {
            $('.brakeStick'+i).addClass('activeValue')
        }
    }
    
    function loadTorque(torque) {
        var format;
        let newTorque = parseInt(torque.toFixed(1)/500*100)
    
        if(newTorque.toString()[0] == "100") {
            format = 10
        }
        else {
            format = newTorque.toString()[0]
        }
    
        $('.torqueValue').text(format+"/"+"10")
        $('.torqueStick').removeClass('activeValue')
    
        var i, toplam = 0;
    
        for(i = 1; i < parseInt(format)+1; i++) {
            $('.torqueStick'+i).addClass('activeValue')
        }
    }
    
    function loadPower(power) {
        var format;
        let newPower = parseInt(power.toFixed(1)/500*100)
    
        if(newPower.toString()[0] == "100") {
            format = 10
        }
        else {
            format = newPower.toString()[0]
        }
    
        $('.powerValue').text(format+"/"+"10")
        $('.powerStick').removeClass('activeValue')
    
        var i, toplam = 0;
    
        for(i = 1; i < parseInt(format)+1; i++) {
            $('.powerStick'+i).addClass('activeValue')
        }
    }
    
    function loadAcceleration(ace) {
        var format;
        let newPower = parseInt(Math.ceil(100*ace))
        if(newPower.toString()[0] == "100") {
            format = 10
        }
        else {
            format = newPower.toString()[0]
        }
    
        $('.aceValue').text(format+"/"+"10")
        $('.aceStick').removeClass('activeValue')
    
        var i, toplam = 0;
    
        for(i = 1; i < parseInt(format)+1; i++) {
            $('.aceStick'+i).addClass('activeValue')
        }
    }
    
    function loadSeat(seat) {
        $('.seatValue').text(seat+"/"+"10")
        $('.seatStick').removeClass('activeValue')
    
        var i, toplam = 0;
    
        for(i = 1; i < parseInt(seat)+1; i++) {
            $('.seatStick'+i).addClass('activeValue')
        }
    }
    
    function selectVehicle(vehicle, price, available) {
        $('.vehicle').removeClass('active')
        $('.vehicle_'+vehicle).addClass('active')
        
        loadVehicleData(vehicle, price, available)
        isAvailable = available

        if (window.parent) {
            window.parent.postMessage({
                action: 'selectVehicle',
                vehicle: vehicle,
                price: price
            }, '*')
        }
    }
    
    function selectCategory(id) {
        $('.category').removeClass('active')
        $('.category_'+id).addClass('active')
    
        $('.vehicle').remove()
        firstVehicle = false
    
        if (window.VEHICLESHOP_DATA && window.VEHICLESHOP_DATA.vehicles && window.VEHICLESHOP_DATA.vehicles[id]) {
            var list = window.VEHICLESHOP_DATA.vehicles[id]
            list.forEach(function(v) {
                window.postMessage({
                    type: "addVehicle",
                    model: v.model,
                    label: v.label,
                    price: v.price,
                    available: true
                }, "*")
            })
        }

        if (window.parent) {
            window.parent.postMessage({
                action: 'selectCategory',
                id: id
            }, '*')
        }
    }
    
    window.addEventListener("keyup", (event) => {
        event.preventDefault();
        if (event.keyCode == 27) {
            exit()
        }
    })
    
    function reset() {
        $('body').hide()
        $('.total').text(formatBalance(0))
        $('.category').remove()
        $('.vehicle').remove()
        $('.colorPalete').remove()
    
        firstCategory = false
        firstVehicle = false
    }
    
    function exit() {
        reset()
        if (window.parent) {
            window.parent.postMessage({ action: 'close' }, '*')
        }
    }
    
    function formatBalance(balance) {
        var formatter = new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: 'USD',
          });
       return formatter.format(balance)   
    }
    
    $(document).ready(function () {
        $(".input").on("keyup", function () {
          var value = $(this).val().toLowerCase();
          $(".vehicle").filter(function () {
            $(this).toggle($(this).text().toLowerCase().indexOf(value) > -1)
          });
        });
    });
    
    function rotate(status) {
        if (window.parent) {
            window.parent.postMessage({ action: 'rotate', status: status }, '*')
        }
    }
    
    let color = document.getElementById('colorInput');
    if (color) {
        color.addEventListener('input', function(e) {
            let newColor = hexToRgb(color.value)
            if (window.parent && newColor) {
                window.parent.postMessage({
                    action: 'changeColor',
                    r: newColor.r,
                    g: newColor.g,
                    b: newColor.b,
                    manuel: true
                }, '*')
            }
        });
    }
    
    function hexToRgb(hex) {
        var result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
        return result ? {
            r: parseInt(result[1], 16),
            g: parseInt(result[2], 16),
            b: parseInt(result[3], 16)
        } : null;
    }
    
    function buy(type) {
        if (window.parent) {
            window.parent.postMessage({
                action: 'buy',
                type: type,
                vehicle: currentVehicleModel,
                price: currentVehiclePrice
            }, '*')
        }
    }
    
    function testDrive() {
        if (window.parent) {
            window.parent.postMessage({
                action: 'testDrive',
                available: isAvailable,
                vehicle: currentVehicleModel
            }, '*')
        }
    }

    // Expose globals for HTML inline onclick handlers
    window.selectCategory = selectCategory
    window.selectVehicle = selectVehicle
    window.changeColor = changeColor
    window.rotate = rotate
    window.buy = buy
    window.testDrive = testDrive
    window.exit = exit
}
